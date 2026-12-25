/**
 * What the dashboard widget does as its list runs out, and when a request fails.
 */
const { test, expect, createCli, logIn } = require( './utils' );

/** WP-CLI helpers for the test site. */
const cli = createCli();

/** Users that the widget lists at a time. */
const ROWS = 5;

test.describe( 'WP Approve User — dashboard widget queue', () => {
	const users = Array.from(
		{ length: ROWS + 1 },
		( _, i ) => `wpau-queue-${ i }-${ Date.now() }`
	);
	const late = `wpau-queue-late-${ Date.now() }`;
	const reviewer = `wpau-queue-reviewer-${ Date.now() }`;

	/**
	 * Opens the dashboard with one pending user, and approves that user after another one registered.
	 *
	 * @param {import('@playwright/test').Page} page Page.
	 * @return {Promise<Object>} The widget and its "Load more" button.
	 */
	async function reviewWhileSomeoneRegisters( page ) {
		cli.php(
			`foreach ( explode( ',', '${ users.slice( 1 ) }' ) as $login ) { update_user_meta( get_user_by( 'login', $login )->ID, 'wp-approve-user', 'approved' ); }`
		);
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/' );
		cli.createUsers( { [ late ]: 'pending' } );

		const widget = page.locator( '#wpau_pending_users' );
		await page
			.locator( '.wpau-pending-row', { hasText: `${ users[ 0 ] }@` } )
			.getByRole( 'button', { name: 'Approve' } )
			.click();
		const loadMore = widget.getByRole( 'button', { name: 'Load more' } );
		await expect( loadMore ).toBeVisible();
		await expect(
			widget.getByRole( 'link', { name: 'View all 1 pending' } )
		).toBeVisible();

		return { widget, loadMore };
	}

	test.beforeEach( () => {
		// Users left over from other specs would show up in the widget.
		cli.php(
			`foreach ( get_users( array( 'meta_key' => 'wp-approve-user', 'meta_value' => 'pending' ) ) as $user ) { update_user_meta( $user->ID, 'wp-approve-user', 'approved' ); }`
		);
		cli.createUsers(
			Object.fromEntries( users.map( ( user ) => [ user, 'pending' ] ) )
		);
		// The widget lists the latest registration first, so no two may share a date.
		cli.php( `
			foreach ( explode( ',', '${ users }' ) as $i => $login ) {
				wp_update_user( array(
					'ID'              => get_user_by( 'login', $login )->ID,
					'user_registered' => gmdate( 'Y-m-d H:i:s', time() - HOUR_IN_SECONDS * ( $i + 1 ) ),
				) );
			}
		` );
	} );

	test.afterEach( () => cli.deleteUsers( [ ...users, late, reviewer ] ) );

	test( 'the list refills until everyone is reviewed', async ( { page } ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/' );

		const widget = page.locator( '#wpau_pending_users' );
		const rows = widget.locator( '.wpau-pending-row' );
		const footer = widget.locator( '.wpau-widget-footer' );
		await expect( rows ).toHaveCount( ROWS );
		await expect( footer ).toContainText(
			`View all ${ ROWS + 1 } pending`
		);

		for ( let left = ROWS; left >= 0; left-- ) {
			const userId = await rows.first().getAttribute( 'data-user-id' );
			const row = widget.locator( `[data-user-id="${ userId }"]` );
			await row.locator( '[data-wpau-action="approve"]' ).click();
			await expect( row ).toHaveCount( 0 );
			await expect( rows ).toHaveCount( Math.min( left, ROWS ) );
		}

		await expect( footer ).toHaveCount( 0 );
		await expect( widget ).toContainText( 'No users awaiting approval.' );
		expect( cli.getStatuses( users ) ).toEqual(
			users.map( () => 'approved' )
		);

		await page.reload();
		await expect(
			widget.getByRole( 'link', { name: 'Approve User settings' } )
		).toHaveAttribute(
			'href',
			/options-general\.php\?page=wp-approve-user/
		);
	} );

	test( 'a failed request shows an error and can be retried', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/' );

		const row = page.locator( '.wpau-pending-row' ).first();
		const userId = await row.getAttribute( 'data-user-id' );

		await page.route( '**/admin-ajax.php*', ( route ) => route.abort(), {
			times: 1,
		} );
		await row.locator( '[data-wpau-action="unapprove"]' ).click();
		await expect( row.getByRole( 'alert' ) ).toContainText(
			'Something went wrong. Please try again.'
		);

		await row.getByRole( 'link', { name: 'Try again' } ).click();
		await expect(
			page.locator( `.wpau-pending-row[data-user-id="${ userId }"]` )
		).toHaveCount( 0 );
		expect(
			cli.php(
				`echo Obenland_Wp_Approve_User::read_status_raw( ${ userId } );`
			)
		).toBe( 'unapproved' );
	} );

	for ( const [ cause, fail, recover ] of [
		[
			'the session ended',
			async ( context ) => {
				const cookies = await context.cookies();
				await context.clearCookies();
				return cookies;
			},
			( context, cookies ) => context.addCookies( cookies ),
		],
		[
			'the site is being updated',
			() =>
				cli.php(
					`file_put_contents( ABSPATH . '.maintenance', '<?php $upgrading = ' . time() . ';' );`
				),
			() => cli.php( `unlink( ABSPATH . '.maintenance' );` ),
		],
	] ) {
		test( `an action can be retried when ${ cause }`, async ( {
			page,
			context,
		} ) => {
			await logIn( page, 'admin', 'password' );
			await page.goto( '/wp-admin/' );
			const row = page.locator( '.wpau-pending-row', {
				hasText: `${ users[ 0 ] }@`,
			} );

			const state = await fail( context );
			try {
				await row.getByRole( 'button', { name: 'Approve' } ).click();
				await expect( row.getByRole( 'alert' ) ).toContainText(
					'Something went wrong. Please try again.'
				);
			} finally {
				await recover( context, state );
			}
			expect( cli.getStatuses( [ users[ 0 ] ] ) ).toEqual( [
				'pending',
			] );

			// The buttons work again, and using one removes the message.
			await row.getByRole( 'button', { name: 'Approve' } ).click();
			await expect( row ).toHaveCount( 0 );
			expect( cli.getStatuses( [ users[ 0 ] ] ) ).toEqual( [
				'approved',
			] );
		} );
	}

	test( 'a reviewer who lost the permission is told so', async ( {
		page,
	} ) => {
		cli.createUsers( { [ reviewer ]: 'approved' } );
		cli.php(
			`get_user_by( 'login', '${ reviewer }' )->set_role( 'administrator' );`
		);
		await logIn( page, reviewer );
		await page.goto( '/wp-admin/' );
		cli.php(
			`get_user_by( 'login', '${ reviewer }' )->set_role( 'subscriber' );`
		);

		const row = page.locator( '.wpau-pending-row', {
			hasText: `${ users[ 0 ] }@`,
		} );
		await row.getByRole( 'button', { name: 'Approve' } ).click();
		await expect( row.getByRole( 'alert' ) ).toContainText(
			'You no longer have permission to do that.'
		);
		expect( cli.getStatuses( [ users[ 0 ] ] ) ).toEqual( [ 'pending' ] );
	} );

	test( 'users someone else already approved only leave the list', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/' );
		cli.php(
			`foreach ( explode( ',', '${ users }' ) as $login ) { update_user_meta( get_user_by( 'login', $login )->ID, 'wp-approve-user', 'approved' ); }`
		);

		for ( const user of users.slice( 0, 2 ) ) {
			const row = page.locator( '.wpau-pending-row', {
				hasText: `${ user }@`,
			} );
			await row.getByRole( 'button', { name: 'Reject' } ).click();
			await expect( row ).toHaveCount( 0 );
			await expect(
				page.locator( '#wpau_pending_users .wpau-widget-footer' )
			).toHaveCount( 0 );
		}
		expect( cli.getStatuses( users ) ).toEqual(
			users.map( () => 'approved' )
		);
	} );

	test( 'a registration in the meantime does not list anyone twice', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/' );
		cli.createUsers( { [ late ]: 'pending' } );

		const row = page.locator( '.wpau-pending-row', {
			hasText: `${ users[ 0 ] }@`,
		} );
		await row.getByRole( 'button', { name: 'Approve' } ).click();
		await expect( row ).toHaveCount( 0 );
		for ( const user of users.slice( 1, ROWS ) ) {
			await expect(
				page.locator( '.wpau-pending-row', { hasText: `${ user }@` } )
			).toHaveCount( 1 );
		}
	} );

	test( 'registrations that came in meanwhile can be loaded', async ( {
		page,
		context,
	} ) => {
		const { widget, loadMore } = await reviewWhileSomeoneRegisters( page );
		const error = widget.getByRole( 'alert' );

		const cookies = await context.cookies();
		await context.clearCookies();
		await loadMore.click();
		await expect( error ).toHaveText(
			'Something went wrong. Please try again.'
		);
		await context.addCookies( cookies );

		await page.route( '**/admin-ajax.php*', ( route ) => route.abort(), {
			times: 1,
		} );
		await Promise.all( [
			page.waitForEvent( 'requestfailed' ),
			loadMore.click(),
		] );
		await expect( error ).toHaveCount( 1 );

		await loadMore.click();
		await expect(
			page.locator( '.wpau-pending-row', { hasText: `${ late }@` } )
		).toBeVisible();
		await expect( loadMore ).toHaveCount( 0 );
		await expect( error ).toHaveCount( 0 );
	} );

	test( 'loading more can be retried when the users are missing from the answer', async ( {
		page,
	} ) => {
		const { widget, loadMore } = await reviewWhileSomeoneRegisters( page );

		/*
		 * Stands in for someone registering between the server's two queries, for the users and for
		 * their number: the real answer, with only the users taken out.
		 */
		await page.route(
			'**/admin-ajax.php*',
			async ( route ) => {
				const response = await route.fetch();
				const answer = await response.json();
				answer.data.html = '';
				await route.fulfill( { response, json: answer } );
			},
			{ times: 1 }
		);
		await loadMore.click();
		await expect( widget.getByRole( 'alert' ) ).toHaveText(
			'Something went wrong. Please try again.'
		);

		await loadMore.click();
		await expect(
			page.locator( '.wpau-pending-row', { hasText: `${ late }@` } )
		).toBeVisible();
	} );

	test( 'loading more says so when nobody is left', async ( { page } ) => {
		const { widget, loadMore } = await reviewWhileSomeoneRegisters( page );
		cli.php(
			`update_user_meta( get_user_by( 'login', '${ late }' )->ID, 'wp-approve-user', 'approved' );`
		);

		await loadMore.click();
		await expect( widget ).toContainText( 'No users awaiting approval.' );
		await expect(
			widget.getByRole( 'link', { name: 'View all' } )
		).toHaveCount( 0 );
	} );

	test( 'reviewing works when another plugin changes the markup', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/' );
		const rows = page.locator( '.wpau-pending-row' );
		const row = page.locator( '.wpau-pending-row', {
			hasText: `${ users[ 0 ] }@`,
		} );
		const list = page.locator( '#wpau_pending_users .wpau-pending-list' );

		// A next row doesn't belong in anything but a list.
		await list.evaluate( ( ul ) => {
			const div = document.createElement( 'div' );
			div.append( ...ul.children );
			ul.replaceWith( div );
		} );
		await row.getByRole( 'button', { name: 'Approve' } ).click();
		await expect( rows ).toHaveCount( ROWS - 1 );
		expect( cli.getStatuses( [ users[ 0 ] ] ) ).toEqual( [ 'approved' ] );

		// Without its row, a button doesn't know whom to approve.
		const errors = [];
		page.on( 'pageerror', ( error ) => errors.push( error.message ) );
		const button = page
			.locator( '.wpau-pending-row', { hasText: `${ users[ 1 ] }@` } )
			.getByRole( 'button', { name: 'Approve' } )
			.first();
		const orphan = await button.elementHandle();
		await orphan.evaluate( ( element ) =>
			element.closest( '#wpau_pending_users .inside' ).append( element )
		);
		await orphan.click();
		expect( errors ).toEqual( [] );
		expect( cli.getStatuses( [ users[ 1 ] ] ) ).toEqual( [ 'pending' ] );
	} );

	test( 'loading more can be retried outside of its paragraph', async ( {
		page,
	} ) => {
		const { widget, loadMore } = await reviewWhileSomeoneRegisters( page );
		await loadMore.evaluate( ( button ) => {
			button.parentNode.after( button );
			button.previousSibling.remove();
		} );

		await page.route( '**/admin-ajax.php*', ( route ) => route.abort(), {
			times: 1,
		} );
		await Promise.all( [
			page.waitForEvent( 'requestfailed' ),
			loadMore.click(),
		] );
		await expect( loadMore ).toBeEnabled();
		await expect( widget.getByRole( 'alert' ) ).toHaveCount( 0 );
	} );
} );
