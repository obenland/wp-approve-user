/**
 * What the dashboard widget does as its list runs out, and when a request fails.
 */
const { test, expect } = require( '@playwright/test' );
const { createCli, logIn } = require( './utils' );

const cli = createCli();
const ROWS = Number( cli.php( `echo WPAU_Dashboard_Widget::ROWS;` ) );

test.describe( 'WP Approve User — dashboard widget queue', () => {
	const users = Array.from(
		{ length: ROWS + 1 },
		( _, i ) => `wpau-queue-${ i }-${ Date.now() }`
	);

	test.beforeEach( () => {
		// Users left over from other specs would show up in the widget.
		cli.php(
			`foreach ( get_users( array( 'meta_key' => 'wp-approve-user', 'meta_value' => 'pending' ) ) as $user ) { update_user_meta( $user->ID, 'wp-approve-user', 'approved' ); }`
		);
		cli.createUsers(
			Object.fromEntries( users.map( ( user ) => [ user, 'pending' ] ) )
		);
	} );

	test.afterEach( () => cli.deleteUsers( users ) );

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
} );
