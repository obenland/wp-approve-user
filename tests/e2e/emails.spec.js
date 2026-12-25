/**
 * Follows registrations through the browser and checks every email they cause,
 * including whether the password links in them work.
 */
const { test, expect } = require( '@playwright/test' );
const {
	PASSWORD,
	createCli,
	logIn,
	register,
	clickRowAction,
} = require( './utils' );

const cli = createCli();
const ADMIN_EMAIL = cli.php( `echo get_option( 'admin_email' );` );

async function setPasswordFromMail( page, mail, username ) {
	const [ link ] = mail.message.match( /http\S+wp-login\.php\?\S*key=\S+/ );
	await page.goto( link );
	// Core fills in a generated password, which would replace one entered earlier.
	await expect( page.locator( '#pass1' ) ).not.toHaveValue( '' );
	await page.locator( '#pass1' ).fill( PASSWORD );
	await page.locator( '#wp-submit' ).click();
	await expect( page.locator( 'body' ) ).toContainText(
		'Your password has been reset.'
	);

	await logIn( page, username );
	await expect( page ).toHaveURL( /\/wp-admin\// );
}

const subjects = ( mails ) =>
	mails.map( ( mail ) => mail.subject.replace( /^\[.*?\] /, '' ) );

test.describe( 'WP Approve User — emails', () => {
	let username;

	test.beforeEach( () => {
		// The dot makes the username differ from the user's URL slug.
		username = `wpau.mail.${ Date.now() }`;
		cli.createUsers( {} );
	} );

	test.afterEach( () => {
		cli.deleteUsers( [ username ] );
		cli.setSettings( null );
	} );

	test( 'a pending registration only notifies the admin, with a link to review it', async ( {
		page,
	} ) => {
		cli.setSettings( {} );
		await register( page, username );

		expect( cli.getStatuses( [ username ] ) ).toEqual( [ 'pending' ] );
		expect( cli.getMails( `${ username }@example.test` ) ).toEqual( [] );

		const mails = cli.getMails( ADMIN_EMAIL );
		expect( mails ).toHaveLength( 1 );
		expect( mails[ 0 ].message ).toContain(
			'/wp-admin/users.php?role=wpau_pending'
		);
	} );

	test( 'an auto-approved registration gets one email with a working password link', async ( {
		page,
	} ) => {
		cli.setSettings( {
			auto_approve_rules: [
				{ type: 'email_domain', value: 'example.test' },
			],
		} );
		await register( page, username );

		expect( cli.getStatuses( [ username ] ) ).toEqual( [ 'approved' ] );
		expect( cli.getMails( ADMIN_EMAIL ) ).toHaveLength( 1 );

		const mails = cli.getMails( `${ username }@example.test` );
		expect( subjects( mails ) ).toEqual( [ 'Login Details' ] );
		await setPasswordFromMail( page, mails[ 0 ], username );
	} );

	test( 'approving a registration sends one email when it contains the password link', async ( {
		page,
		browser,
	} ) => {
		cli.setSettings( {
			'wpau-send-approve-email': true,
			'wpau-approve-email':
				'Hi USERNAME, BLOG_TITLE (BLOG_URL) approved you. Log in at LOGINLINK or set a password: RESETLINK',
		} );
		await register( page, username );

		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/users.php?role=wpau_pending' );
		await clickRowAction( page, username, 'a.submitapprove' );

		const mails = cli.getMails( `${ username }@example.test` );
		expect( subjects( mails ) ).toEqual( [ 'Registration approved' ] );
		expect( mails[ 0 ].message ).toContain( `Hi ${ username }, ` );
		expect( mails[ 0 ].message ).not.toMatch(
			/BLOG_TITLE|BLOG_URL|LOGINLINK|RESETLINK/
		);

		const context = await browser.newContext();
		await setPasswordFromMail(
			await context.newPage(),
			mails[ 0 ],
			username
		);
		await context.close();

		// Changing the status back and forth doesn't email the user again.
		await page.goto( `/wp-admin/users.php?s=${ username }` );
		await clickRowAction( page, username, 'a.submitunapprove' );
		await page.goto( `/wp-admin/users.php?s=${ username }` );
		await clickRowAction( page, username, 'a.submitapprove' );
		expect( cli.getStatuses( [ username ] ) ).toEqual( [ 'approved' ] );
		expect(
			subjects( cli.getMails( `${ username }@example.test` ) )
		).toEqual( [ 'Registration approved' ] );
	} );

	test( 'approving a registration adds the password email when the approval email has no link', async ( {
		page,
	} ) => {
		cli.setSettings( {
			'wpau-send-approve-email': true,
			'wpau-approve-email': 'Welcome USERNAME',
		} );
		await register( page, username );

		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/users.php?role=wpau_pending' );
		await clickRowAction( page, username, 'a.submitapprove' );

		expect(
			subjects( cli.getMails( `${ username }@example.test` ) )
		).toEqual( [ 'Login Details', 'Registration approved' ] );
	} );

	test( 'deleting an unapproved registration sends the unapproval email', async ( {
		page,
	} ) => {
		cli.setSettings( {
			'wpau-send-unapprove-email': true,
			'wpau-unapprove-email': 'Sorry USERNAME',
		} );
		await register( page, username );

		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/users.php?role=wpau_pending' );
		await clickRowAction( page, username, 'a.submitunapprove' );
		expect( cli.getMails( `${ username }@example.test` ) ).toEqual( [] );

		await page.goto( `/wp-admin/users.php?s=${ username }` );
		await clickRowAction( page, username, 'a.submitdelete' );
		await page.locator( '#submit' ).click();
		await expect( page.locator( '#message' ) ).toContainText(
			'User deleted.'
		);

		const mails = cli.getMails( `${ username }@example.test` );
		expect( subjects( mails ) ).toEqual( [ 'Registration unapproved' ] );
		expect( mails[ 0 ].message ).toBe( `Sorry ${ username }` );
	} );
} );

test.describe( 'WP Approve User — auto-approval of browser registrations', () => {
	const rules = [
		[ 'email_suffix', '.test', 'approved' ],
		[ 'email_suffix', '.edu', 'pending' ],
		[ 'ip_range', '0.0.0.0/0', 'approved' ],
		[ 'ip_range', '203.0.113.7', 'pending' ],
	];

	test.afterAll( () => cli.setSettings( null ) );

	for ( const [ type, value, status ] of rules ) {
		test( `${ type } rule “${ value }” leaves the user ${ status }`, async ( {
			page,
		} ) => {
			const username = `wpau-rule-${ Date.now() }`;
			cli.setSettings( { auto_approve_rules: [ { type, value } ] } );

			try {
				await register( page, username );

				expect( cli.getStatuses( [ username ] ) ).toEqual( [ status ] );
				expect(
					cli.php(
						`echo count( get_user_meta( get_user_by( 'login', '${ username }' )->ID, 'wp-approve-user-ip' ) );`
					)
				).toBe( '0' );
			} finally {
				cli.deleteUsers( [ username ] );
			}
		} );
	}
} );
