/**
 * Activating the plugin approves users who predate it, and updating it migrates old data.
 */
const { test, expect } = require( '@playwright/test' );
const { createCli, logIn } = require( './utils' );

const cli = createCli();

test.describe.serial( 'WP Approve User — activation and updates', () => {
	const stamp = Date.now();
	const pending = `wpau-act-p-${ stamp }`;
	const unapproved = `wpau-act-u-${ stamp }`;
	const statusless = `wpau-act-n-${ stamp }`;
	const users = [ pending, unapproved, statusless ];

	test.beforeAll( () => {
		cli.createUsers( {
			[ pending ]: 'pending',
			[ unapproved ]: 'unapproved',
			[ statusless ]: null,
		} );
	} );

	test.afterAll( () => {
		cli.php(
			`activate_plugin( 'wp-approve-user/wp-approve-user.php' ); wp_clear_scheduled_hook( 'wpau_allowlist_users_cron' );`
		);
		cli.deleteUsers( users );
	} );

	test( 'reactivating the plugin only approves users without a status', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( '/wp-admin/plugins.php' );
		await page.locator( '#deactivate-wp-approve-user' ).click();
		await page.locator( '#activate-wp-approve-user' ).click();
		await expect(
			page.locator( '#deactivate-wp-approve-user' )
		).toBeVisible();

		expect( cli.getStatuses( users ) ).toEqual( [
			'pending',
			'unapproved',
			'approved',
		] );
	} );

	test( 'updating deletes the IP addresses that earlier versions stored', async ( {
		page,
	} ) => {
		cli.php( `
			update_user_meta( get_user_by( 'login', '${ pending }' )->ID, 'wp-approve-user-ip', '203.0.113.7' );
			update_site_option( 'wpau_db_version', 13 );
		` );

		await logIn( page, 'admin', 'password' );
		await expect( page.locator( '#wpadminbar' ) ).toBeVisible();

		expect(
			cli.php(
				`echo wp_json_encode( metadata_exists( 'user', get_user_by( 'login', '${ pending }' )->ID, 'wp-approve-user-ip' ) );`
			)
		).toBe( 'false' );
	} );
} );
