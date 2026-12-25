const { test, expect, createCli, logIn } = require( './utils' );

const cli = createCli();

test.describe.serial( 'WP Approve User', () => {
	const username = `wpau-e2e-${ Date.now() }`;

	test.beforeAll( () => cli.createUsers( { [ username ]: 'pending' } ) );
	test.afterAll( () => cli.deleteUsers( [ username ] ) );

	test( 'pending user is blocked from logging in', async ( { page } ) => {
		await logIn( page, username );
		await expect( page.locator( '#login_error' ) ).toContainText(
			'Your account must be confirmed before you can log in.'
		);
	} );

	test( 'admin approves pending user via row action', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/users.php?role=wpau_pending' );

		const userRow = page.locator( '#the-list tr', { hasText: username } );
		await expect( userRow ).toBeVisible();

		// WP core hides row actions via `visibility: hidden` until the row is hovered.
		await userRow.hover();
		await userRow.locator( 'a.submitapprove' ).click();

		await expect(
			page.locator( '#setting-error-wpau-approved' )
		).toContainText( /user approved\./i );

		await page.goto( '/wp-admin/users.php?role=wpau_pending' );
		await expect(
			page.locator( '#the-list tr', { hasText: username } )
		).toHaveCount( 0 );
	} );

	test( 'approved user can access wp-admin', async ( { page } ) => {
		await logIn( page, username );
		await expect( page ).toHaveURL( /\/wp-admin\// );
	} );
} );
