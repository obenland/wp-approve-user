/**
 * Ways into the site besides the login form, and users who never registered themselves.
 */
const { test, expect } = require( '@playwright/test' );
const { PASSWORD, createCli, logIn, clickRowAction } = require( './utils' );

/** WP-CLI helpers for the test site. */
const cli = createCli();

test.describe( 'WP Approve User — access', () => {
	const stamp = Date.now();
	const approved = `wpau-access-a-${ stamp }`;
	const pending = `wpau-access-p-${ stamp }`;
	const unapproved = `wpau-access-u-${ stamp }`;
	const created = `wpau-access-c-${ stamp }`;

	test.beforeAll( () => {
		cli.createUsers( {
			[ approved ]: 'approved',
			[ pending ]: 'pending',
			[ unapproved ]: 'unapproved',
		} );
	} );

	test.afterAll( () => {
		cli.deleteUsers( [ approved, pending, unapproved, created ] );
	} );

	test( 'Application Passwords only work for approved users', async ( {
		request,
	} ) => {
		for ( const [ user, status ] of [
			[ approved, 200 ],
			[ pending, 401 ],
			[ unapproved, 401 ],
		] ) {
			const appPassword = cli.php( `
				list( $password ) = WP_Application_Passwords::create_new_application_password(
					get_user_by( 'login', '${ user }' )->ID,
					array( 'name' => 'e2e' )
				);
				echo $password;
			` );
			const response = await request.get(
				'/index.php?rest_route=/wp/v2/users/me',
				{
					headers: {
						Authorization: `Basic ${ Buffer.from(
							`${ user }:${ appPassword }`
						).toString( 'base64' ) }`,
					},
				}
			);
			expect( response.status(), user ).toBe( status );
		}
	} );

	test( 'the site admin is never locked out', async ( { page } ) => {
		const [ status ] = cli.getStatuses( [ 'admin' ] );

		cli.php(
			`update_user_meta( get_user_by( 'login', 'admin' )->ID, 'wp-approve-user', 'unapproved' );`
		);
		try {
			await logIn( page, 'admin', 'password' );
			await expect( page ).toHaveURL( /\/wp-admin\// );
		} finally {
			cli.php(
				`update_user_meta( get_user_by( 'login', 'admin' )->ID, 'wp-approve-user', '${ status || 'approved' }' );`
			);
		}
	} );

	test( 'unapproving a user ends their session', async ( {
		page,
		browser,
	} ) => {
		const context = await browser.newContext();
		const userPage = await context.newPage();
		await logIn( userPage, approved );
		await expect( userPage ).toHaveURL( /\/wp-admin\// );

		await logIn( page, 'admin', 'password' );
		await page.goto( `/wp-admin/users.php?s=${ approved }` );
		await clickRowAction( page, approved, 'a.submitunapprove' );

		await userPage.goto( '/wp-admin/profile.php' );
		await expect( userPage ).toHaveURL( /wp-login\.php/ );
		await context.close();
	} );

	test( 'a user an admin creates can log in right away', async ( {
		page,
		browser,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/user-new.php' );
		await page.locator( '#user_login' ).fill( created );
		await page.locator( '#email' ).fill( `${ created }@example.test` );
		await page.locator( '#pass1' ).fill( PASSWORD );
		await page.locator( '#createusersub' ).click();
		await expect( page.locator( '#message' ) ).toContainText(
			'New user created.'
		);

		const context = await browser.newContext();
		const userPage = await context.newPage();
		await logIn( userPage, created );
		await expect( userPage ).toHaveURL( /\/wp-admin\// );
		await context.close();
	} );
} );
