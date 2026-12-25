/**
 * The translations that ship with the plugin.
 */
const { test, expect } = require( '@playwright/test' );
const { createCli, logIn } = require( './utils' );

const cli = createCli();

test.describe( 'WP Approve User — translations', () => {
	const admin = `wpau-lang-admin-${ Date.now() }`;
	const pending = `wpau-lang-p-${ Date.now() }`;

	test.beforeAll( () => {
		cli.createUsers( { [ admin ]: 'approved', [ pending ]: 'pending' } );
		cli.php( `
			$user = get_user_by( 'login', '${ admin }' );
			$user->set_role( 'administrator' );
			update_user_meta( $user->ID, 'locale', 'de_DE' );
		` );
	} );

	test.afterAll( () => cli.deleteUsers( [ admin, pending ] ) );

	test( 'the users list is translated for an admin who uses German', async ( {
		page,
	} ) => {
		await logIn( page, admin );
		await page.goto( `/wp-admin/users.php?s=${ pending }` );

		const row = page.locator( '#the-list tr', { hasText: pending } );
		await row.hover();
		await expect(
			row.getByRole( 'link', { name: 'Genehmigen' } )
		).toBeVisible();
	} );
} );
