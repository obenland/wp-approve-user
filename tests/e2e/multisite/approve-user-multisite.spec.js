const { test, expect, createCli, logIn } = require( '../utils' );

const cli = createCli();

/**
 * Builds a unique username. Networks only allow lowercase letters and numbers.
 *
 * @param {string} suffix Tells the users of the tests apart.
 * @return {string} Username.
 */
function makeUsername( suffix ) {
	return `wpaums${ suffix }${ Date.now() }`;
}

test.describe.serial( 'WP Approve User multisite — super admin bypass', () => {
	const username = makeUsername( 'super' );

	test.beforeAll( () =>
		cli.createUsers(
			{ [ username ]: 'unapproved' },
			`grant_super_admin( $ids['${ username }'] );`
		)
	);

	test.afterAll( () => {
		cli.php(
			`revoke_super_admin( get_user_by( 'login', '${ username }' )->ID );`
		);
		cli.deleteUsers( [ username ] );
	} );

	test( 'super admin marked unapproved can still log in', async ( {
		page,
	} ) => {
		await logIn( page, username );
		await expect( page ).toHaveURL( /\/wp-admin\// );
		await expect( page.locator( '#login_error' ) ).toHaveCount( 0 );
	} );
} );

test.describe
	.serial( 'WP Approve User multisite — network row + bulk actions', () => {
	const rowUser = makeUsername( 'row' );
	const bulkUser = makeUsername( 'bulk' );

	test.beforeAll( () =>
		cli.createUsers( {
			[ rowUser ]: 'pending',
			[ bulkUser ]: 'pending',
		} )
	);
	test.afterAll( () => cli.deleteUsers( [ rowUser, bulkUser ] ) );

	test( 'pending sub-view renders in network users list with both pending users', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/network/users.php' );

		const pendingLink = page.locator( '.subsubsub li.pending a' );
		await expect( pendingLink ).toContainText( /Pending/ );
		await expect( pendingLink.locator( '.count' ) ).toContainText( /\d+/ );

		await pendingLink.click();
		await expect(
			page.locator( '#the-list tr', { hasText: rowUser } )
		).toBeVisible();
		await expect(
			page.locator( '#the-list tr', { hasText: bulkUser } )
		).toBeVisible();
	} );

	test( 'admin approves pending user via row action on network users list', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/network/users.php?role=wpau_pending' );

		const userRow = page.locator( '#the-list tr', { hasText: rowUser } );
		await expect( userRow ).toBeVisible();

		await userRow.hover();
		await userRow.locator( 'a.submitapprove' ).click();

		await expect(
			page.locator( '#setting-error-wpau-approved' )
		).toContainText( /user approved\./i );

		expect( cli.getStatuses( [ rowUser ] ) ).toEqual( [ 'approved' ] );
	} );

	test( 'bulk approve from network users list approves remaining pending user', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/network/users.php?role=wpau_pending' );

		const userRow = page.locator( '#the-list tr', { hasText: bulkUser } );
		await expect( userRow ).toBeVisible();
		await userRow
			.locator( 'input[type="checkbox"][name="allusers[]"]' )
			.check();

		await page
			.locator( 'select[name="action"]' )
			.selectOption( 'wpau_bulk_approve' );
		await page.locator( '#doaction' ).click();

		await expect(
			page.locator( '#setting-error-wpau-approved' )
		).toContainText( /user approved\./i );

		expect( cli.getStatuses( [ bulkUser ] ) ).toEqual( [ 'approved' ] );
	} );
} );

test.describe.serial( 'WP Approve User multisite — per-site row action', () => {
	const siteUser = makeUsername( 'site' );
	let subId;

	test.beforeAll( () => {
		subId = Number(
			cli.createUsers(
				{ [ siteUser ]: 'pending' },
				`
					$sub_id = get_id_from_blogname( 'sub' );
					add_user_to_blog( $sub_id, $ids['${ siteUser }'], 'subscriber' );
					echo $sub_id;
				`
			)
		);
		expect( subId ).toBeGreaterThan( 1 );
	} );

	test.afterAll( () => cli.deleteUsers( [ siteUser ] ) );

	test( 'approve from per-site users screen round-trips id and updates meta', async ( {
		adminPage: page,
	} ) => {
		await page.goto(
			`/wp-admin/network/site-users.php?id=${ subId }&role=wpau_pending`
		);

		const userRow = page.locator( '#the-list tr', {
			hasText: siteUser,
		} );
		await expect( userRow ).toBeVisible();

		await userRow.hover();
		const approveLink = userRow.locator( 'a.submitapprove' );
		// The approve link must round-trip the site id query arg so the
		// per-site context survives the action handler.
		await expect( approveLink ).toHaveAttribute(
			'href',
			new RegExp( `id=${ subId }` )
		);
		await approveLink.click();

		await expect(
			page.locator( '#setting-error-wpau-approved' )
		).toContainText( '1 User approved.' );
		expect( cli.getStatuses( [ siteUser ] ) ).toEqual( [ 'approved' ] );
	} );
} );

test.describe( 'WP Approve User multisite — settings page lives under network settings', () => {
	test( 'settings page is reachable under network admin settings', async ( {
		adminPage: page,
	} ) => {
		// Should NOT exist on the per-site Settings menu. Hitting the per-site
		// URL either redirects or shows an error — what matters is that the
		// plugin's settings heading isn't there.
		await page.goto( '/wp-admin/options-general.php?page=wp-approve-user' );
		await expect(
			page.locator( '.wrap h2', { hasText: 'Approve User Settings' } )
		).toHaveCount( 0 );

		// Should exist under network admin settings.
		await page.goto(
			'/wp-admin/network/settings.php?page=wp-approve-user'
		);
		await expect(
			page.locator( 'h2', { hasText: 'Approve User Settings' } )
		).toBeVisible();

		// SITE_NAME placeholder is documented under multisite.
		await expect( page.locator( 'body' ) ).toContainText( 'SITE_NAME' );
	} );
} );

test.describe
	.serial( 'WP Approve User multisite — SITE_NAME placeholder is rendered in approval mail', () => {
	const mailUser = makeUsername( 'mail' );

	test.beforeAll( () => {
		cli.setSettings( null );
		cli.createUsers(
			{ [ mailUser ]: 'registered:pending' },
			// Unlike the network settings screen, this stores the settings of the main site.
			`
				update_option( 'wp-approve-user', array(
					'wpau-send-approve-email'   => true,
					'wpau-approve-email'        => 'Welcome USERNAME to SITE_NAME',
					'wpau-send-unapprove-email' => false,
					'wpau-unapprove-email'      => '',
				) );
			`
		);
	} );

	test.afterAll( () => {
		cli.deleteUsers( [ mailUser ] );
		cli.setSettings( null );
	} );

	test( 'approval email contains the substituted site name', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/network/users.php?role=wpau_pending' );

		const userRow = page.locator( '#the-list tr', {
			hasText: mailUser,
		} );
		await expect( userRow ).toBeVisible();
		await userRow.hover();
		await userRow.locator( 'a.submitapprove' ).click();

		await expect(
			page.locator( '#setting-error-wpau-approved' )
		).toContainText( /user approved\./i );

		// The mail-sent meta confirms wp_mail() ran for this user.
		expect(
			cli.php(
				`echo get_user_meta( get_user_by( 'login', '${ mailUser }' )->ID, 'wp-approve-user-mail-sent', true );`
			)
		).toBe( '1' );

		// Inspect the captured mail bucket from the mu-plugin shim. The
		// approval flow may dispatch multiple mails (for new registrants
		// it also kicks off a "set your password" message); we want the
		// one whose subject matches the plugin's "Registration approved"
		// template.
		const mine = cli
			.getMails( `${ mailUser }@example.test` )
			.find( ( { subject } ) =>
				/Registration approved/i.test( subject )
			);
		expect( mine ).toBeTruthy();
		// SITE_NAME should have been substituted with a non-empty string,
		// not left as the literal placeholder.
		expect( mine.message ).not.toContain( 'SITE_NAME' );
		expect( mine.message ).toContain( mailUser );
		expect( mine.message ).toMatch( /Welcome .+ to .+/ );
	} );
} );
