/**
 * Network-wide settings, dashboards, emails and user lists.
 */
const { test, expect } = require( '@playwright/test' );
const { PASSWORD, createCli, logIn, clickRowAction } = require( '../utils' );

const cli = createCli();
const SETTINGS_URL = '/wp-admin/network/settings.php?page=wp-approve-user';
const SUB_ID = Number( cli.php( `echo get_id_from_blogname( 'sub' );` ) );

// Usernames on multisite are lowercase letters and numbers only.
const makeUsername = ( name ) => `wpaunet${ name }${ Date.now() }`;

test.describe( 'WP Approve User multisite — settings', () => {
	test.beforeEach( () => cli.setSettings( null ) );
	test.afterAll( () => cli.setSettings( null ) );

	test( 'network settings are saved for the whole network', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( SETTINGS_URL );
		await page.locator( '#wpau-send-approve-email' ).check();
		await page.locator( '#wpau-approve-email' ).fill( 'Welcome USERNAME' );
		await page.locator( '#wpau-send-unapprove-email' ).uncheck();
		await page
			.locator( '.wpau-auto-approve-rule-value' )
			.fill( 'example.test' );
		await page.locator( '#submit' ).click();

		await expect( page ).toHaveURL( /page=wp-approve-user/ );
		await expect(
			page.locator( '.notice', { hasText: 'Settings saved.' } )
		).toHaveCount( 1 );

		await page.goto( SETTINGS_URL );
		await expect(
			page.locator( '#wpau-send-approve-email' )
		).toBeChecked();
		await expect(
			page.locator( '#wpau-send-unapprove-email' )
		).not.toBeChecked();
		await expect( page.locator( '#wpau-approve-email' ) ).toHaveValue(
			'Welcome USERNAME'
		);
		await expect(
			page.locator( '.wpau-auto-approve-rule-value' ).first()
		).toHaveValue( 'example.test' );
	} );

	test( 'an invalid rule is ignored with a notice', async ( { page } ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( SETTINGS_URL );
		await page
			.locator( '.wpau-auto-approve-rule-value' )
			.fill( 'not a domain' );
		await page.locator( '#submit' ).click();

		await expect(
			page.locator( '.notice', { hasText: 'not a domain' } )
		).toContainText( 'rules were ignored' );
	} );
} );

test.describe( 'WP Approve User multisite — users', () => {
	const approve = makeUsername( 'approve' );
	const reject = makeUsername( 'reject' );
	const siteUser = makeUsername( 'site' );
	const siteAdmin = makeUsername( 'siteadmin' );
	const users = [ approve, reject, siteUser, siteAdmin ];

	test.beforeEach( () => {
		// Users left over from other specs would show up in the lists.
		cli.php(
			`foreach ( get_users( array( 'blog_id' => 0, 'meta_key' => 'wp-approve-user', 'meta_value' => 'pending' ) ) as $user ) { update_user_meta( $user->ID, 'wp-approve-user', 'approved' ); }`
		);
		cli.createUsers( {
			[ approve ]: 'pending',
			[ reject ]: 'pending',
			[ siteUser ]: 'pending',
			[ siteAdmin ]: 'approved',
		} );
		cli.php( `
			foreach ( array( '${ siteUser }' => 'subscriber', '${ siteAdmin }' => 'administrator' ) as $login => $role ) {
				$id = get_user_by( 'login', $login )->ID;
				add_user_to_blog( ${ SUB_ID }, $id, $role );
				remove_user_from_blog( $id, get_main_site_id() );
			}
		` );
	} );

	test.afterEach( () => {
		cli.deleteUsers( users );
		cli.setSettings( null );
	} );

	test( 'the network dashboard approves and rejects users of any site', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/network/' );

		const widget = page.locator( '#wpau_pending_users' );
		const row = ( user ) =>
			widget.locator( '.wpau-pending-row', { hasText: user } );
		await expect( widget.locator( '.wpau-widget-footer' ) ).toContainText(
			'View all 3 pending'
		);

		await row( siteUser ).locator( '[data-wpau-action="approve"]' ).click();
		await expect( row( siteUser ) ).toHaveCount( 0 );
		await expect( widget.locator( '.wpau-widget-footer' ) ).toContainText(
			'View all 2 pending'
		);

		await row( reject ).locator( '[data-wpau-action="unapprove"]' ).click();
		await expect( row( reject ) ).toHaveCount( 0 );
		await expect( row( approve ) ).toBeVisible();

		expect( cli.getStatuses( [ siteUser, reject, approve ] ) ).toEqual( [
			'approved',
			'unapproved',
			'pending',
		] );
	} );

	test( 'site admins see pending users of their site without buttons', async ( {
		page,
	} ) => {
		await logIn( page, siteAdmin );
		await page.goto( '/sub/wp-admin/' );

		const rows = page.locator( '#wpau_pending_users .wpau-pending-row' );
		await expect( rows ).toHaveCount( 1 );
		await expect( rows ).toContainText( siteUser );
		await expect( rows.locator( 'button' ) ).toHaveCount( 0 );
	} );

	test( 'the empty widget links to the network settings for super admins only', async ( {
		page,
		browser,
	} ) => {
		cli.deleteUsers( [ approve, reject, siteUser ] );
		const link = ( targetPage ) =>
			targetPage
				.locator( '#wpau_pending_users' )
				.getByRole( 'link', { name: 'Approve User settings' } );

		await logIn( page, 'admin', 'password' );
		await page.goto( '/sub/wp-admin/' );
		await link( page ).click();
		await expect(
			page.locator( 'h2', { hasText: 'Approve User Settings' } )
		).toBeVisible();

		const context = await browser.newContext();
		const adminPage = await context.newPage();
		await logIn( adminPage, siteAdmin );
		await adminPage.goto( '/sub/wp-admin/' );
		await expect(
			adminPage.locator( '#wpau_pending_users' )
		).toContainText( 'No users awaiting approval.' );
		await expect( link( adminPage ) ).toHaveCount( 0 );
		await context.close();
	} );

	test( 'the Users tab of a site only counts its own users', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );

		await page.goto( '/wp-admin/network/users.php' );
		await expect(
			page.locator( '.subsubsub li.pending .count' )
		).toHaveText( '(3)' );

		await page.goto( `/wp-admin/network/site-users.php?id=${ SUB_ID }` );
		await expect(
			page.locator( '.subsubsub li.pending .count' )
		).toHaveText( '(1)' );
		await page.locator( '.subsubsub li.pending a' ).click();
		await expect( page.locator( '#the-list tr' ) ).toHaveCount( 1 );
		await expect( page.locator( '#the-list' ) ).toContainText( siteUser );
	} );

	test( 'actions on the Users tab of a site are confirmed', async ( {
		page,
	} ) => {
		const url = `/wp-admin/network/site-users.php?id=${ SUB_ID }&role=subscriber`;
		const applyBulkAction = async ( label ) => {
			await page
				.getByRole( 'checkbox', { name: `Select ${ siteUser }` } )
				.check();
			await page
				.locator( '#bulk-action-selector-top' )
				.selectOption( { label } );
			await page.locator( '#doaction' ).click();
		};

		await logIn( page, 'admin', 'password' );
		for ( const [ act, status ] of [
			[ () => applyBulkAction( 'Approve' ), 'approved' ],
			[ () => applyBulkAction( 'Unapprove' ), 'unapproved' ],
			[
				() => clickRowAction( page, siteUser, 'a.submitapprove' ),
				'approved',
			],
			[
				() => clickRowAction( page, siteUser, 'a.submitunapprove' ),
				'unapproved',
			],
		] ) {
			await page.goto( url );
			await act();
			await expect(
				page.locator( `#setting-error-wpau-${ status }` )
			).toContainText( `1 User ${ status }.` );
			// Core's own notice, which would be empty.
			await expect( page.locator( '#message' ) ).toHaveCount( 0 );
			expect( cli.getStatuses( [ siteUser, approve ] ) ).toEqual( [
				status,
				'pending',
			] );
		}
	} );

	test( 'the Users tab of a site keeps working after an action', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( `/wp-admin/network/site-users.php?id=${ SUB_ID }` );

		await clickRowAction( page, siteUser, 'a.submitapprove' );
		await page.locator( 'thead #username a' ).click();
		await expect( page ).toHaveURL( /orderby=login/ );
		await expect( page.locator( '#the-list' ) ).toContainText( siteUser );

		await clickRowAction( page, siteUser, 'a.submitunapprove' );
		await page.locator( '#submit-add-existing-user' ).click();
		await expect( page.locator( '#message' ) ).toContainText(
			'Enter the username of an existing user.'
		);
	} );

	test( 'unapproving on the network Users screen blocks the login', async ( {
		page,
		browser,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( `/wp-admin/network/users.php?s=${ siteAdmin }` );
		await clickRowAction( page, siteAdmin, 'a.submitunapprove' );
		await expect(
			page.locator( '#setting-error-wpau-unapproved' )
		).toBeVisible();

		const context = await browser.newContext();
		const userPage = await context.newPage();
		await logIn( userPage, siteAdmin );
		await expect( userPage.locator( '#login_error' ) ).toContainText(
			'Your account must be confirmed before you can log in.'
		);
		await context.close();
	} );

	test( 'deleting an unapproved registration sends the unapproval email', async ( {
		page,
	} ) => {
		cli.setSettings( {
			'wpau-send-unapprove-email': true,
			'wpau-unapprove-email': 'Sorry USERNAME',
		} );
		cli.createUsers( {} );
		cli.php( `
			$id = get_user_by( 'login', '${ reject }' )->ID;
			update_user_meta( $id, 'wp-approve-user', 'unapproved' );
			update_user_meta( $id, 'wp-approve-user-new-registration', true );
		` );

		await logIn( page, 'admin', 'password' );
		await page.goto( `/wp-admin/network/users.php?s=${ reject }` );
		await clickRowAction( page, reject, 'a.delete' );
		await page.getByRole( 'button', { name: 'Confirm Deletion' } ).click();
		await expect( page.locator( '#message' ) ).toContainText(
			'User deleted.'
		);

		expect(
			cli
				.getMails( `${ reject }@example.test` )
				.map( ( mail ) => mail.message )
		).toEqual( [ `Sorry ${ reject }` ] );
	} );
} );

test.describe( 'WP Approve User multisite — closed registration', () => {
	test.beforeAll( () =>
		cli.php( `update_site_option( 'registration', 'none' );` )
	);
	test.afterAll( () =>
		cli.php( `update_site_option( 'registration', 'user' );` )
	);

	test( 'super admins are asked to open registration for the network', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/network/' );
		await page
			.getByRole( 'link', { name: 'enable user registrations' } )
			.click();
		await expect( page ).toHaveURL( /\/network\/settings\.php$/ );
		await expect(
			page.getByRole( 'radio', { name: 'Registration is disabled' } )
		).toBeChecked();
	} );
} );

test.describe( 'WP Approve User multisite — signup', () => {
	const username = makeUsername( 'signup' );

	test.beforeAll( () => cli.createUsers( {} ) );
	test.afterAll( () => cli.deleteUsers( [ username ] ) );

	test( 'activated signups wait for approval', async ( { page } ) => {
		await page.goto( '/wp-signup.php' );
		await page.locator( '#user_name' ).fill( username );
		await page
			.locator( '#user_email' )
			.fill( `${ username }@example.test` );
		await page.locator( '#setupform input[type="submit"]' ).click();
		await expect( page.locator( 'body' ) ).toContainText(
			'is your new username'
		);

		const [ mail ] = cli.getMails( `${ username }@example.test` );
		await page.goto(
			mail.message.match( /http\S+wp-activate\.php\S+/ )[ 0 ]
		);
		await expect( page.locator( 'body' ) ).toContainText(
			'Your account is now active!'
		);
		expect( cli.getStatuses( [ username ] ) ).toEqual( [ 'pending' ] );

		cli.php(
			`wp_set_password( '${ PASSWORD }', get_user_by( 'login', '${ username }' )->ID );`
		);
		await logIn( page, username );
		await expect( page.locator( '#login_error' ) ).toContainText(
			'Your account must be confirmed before you can log in.'
		);
	} );
} );
