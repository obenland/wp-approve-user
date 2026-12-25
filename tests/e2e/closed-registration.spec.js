/**
 * Closing registration must not switch off the approval check, and reopening it
 * must not approve anyone who still waits for approval.
 */
const { test, expect } = require( '@playwright/test' );
const { createCli, logIn, clickRowAction } = require( './utils' );

const cli = createCli();

test.describe.serial( 'WP Approve User — closed registration', () => {
	const stamp = Date.now();
	const pending = `wpau-closed-p-${ stamp }`;
	const unapproved = `wpau-closed-u-${ stamp }`;
	const approvable = `wpau-closed-a-${ stamp }`;
	const statusless = `wpau-closed-n-${ stamp }`;
	const users = [ pending, unapproved, approvable, statusless ];

	test.beforeAll( () => {
		cli.createUsers( {
			[ pending ]: 'pending',
			[ unapproved ]: 'unapproved',
			[ approvable ]: 'pending',
			[ statusless ]: null,
		} );
		cli.php( `update_option( 'users_can_register', 0 );` );
	} );

	test.afterAll( () => {
		cli.php( `update_option( 'users_can_register', 1 );` );
		cli.deleteUsers( users );
	} );

	test( 'pending and unapproved users still cannot log in', async ( {
		page,
	} ) => {
		for ( const user of [ pending, unapproved ] ) {
			await logIn( page, user );
			await expect( page.locator( '#login_error' ) ).toContainText(
				'Your account must be confirmed before you can log in.'
			);
		}
	} );

	test( 'admins can still approve users and are asked to open registration', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/users.php?role=wpau_pending' );

		const notice = page.locator( '.notice', {
			hasText: 'enable user registrations',
		} );
		await expect( notice ).toHaveCount( 1 );

		await clickRowAction( page, approvable, 'a.submitapprove' );
		await expect(
			page.locator( '#setting-error-wpau-approved' )
		).toHaveCount( 1 );
		expect( cli.getStatuses( [ approvable ] ) ).toEqual( [ 'approved' ] );

		await page.goto( '/wp-admin/options-general.php' );
		await expect( notice ).toHaveCount( 0 );
	} );

	test( 'reopening registration only approves users without a status and removes the request', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/options-general.php' );
		await page.locator( '#users_can_register' ).check();
		await page.locator( '#submit' ).click();
		await expect(
			page.locator( '#setting-error-settings_updated' )
		).toBeVisible();

		expect(
			cli.getStatuses( [ pending, unapproved, statusless ] )
		).toEqual( [ 'pending', 'unapproved', 'approved' ] );

		await page.goto( '/wp-admin/users.php' );
		await expect(
			page.locator( '.notice', { hasText: 'enable user registrations' } )
		).toHaveCount( 0 );
	} );
} );
