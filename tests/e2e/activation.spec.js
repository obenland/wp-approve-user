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

	test( 'updating converts the statuses of early versions', async ( {
		page,
	} ) => {
		cli.php( `
			global $wpdb;
			foreach ( array( '${ statusless }' => '1', '${ pending }' => '' ) as $login => $value ) {
				$wpdb->update(
					$wpdb->usermeta,
					array( 'meta_value' => $value ),
					array( 'user_id' => get_user_by( 'login', $login )->ID, 'meta_key' => 'wp-approve-user' )
				);
			}
			delete_user_meta( get_user_by( 'login', '${ unapproved }' )->ID, 'wp-approve-user' );
			update_site_option( 'wpau_db_version', 11 );
		` );

		await logIn( page, 'admin', 'password' );
		await expect( page.locator( '#wpadminbar' ) ).toBeVisible();

		expect(
			cli.getStatuses( [ statusless, pending, unapproved ] )
		).toEqual( [ 'approved', 'pending', 'approved' ] );
	} );

	test( 'activating the plugin on a large site approves everyone in batches', async ( {
		page,
	} ) => {
		const prefix = `wpau-act-many-${ stamp }-`;
		const countWithoutStatus = () =>
			Number(
				cli.php( `
					global $wpdb;
					echo $wpdb->get_var( "SELECT COUNT(*) FROM $wpdb->users LEFT JOIN $wpdb->usermeta ON user_id = ID AND meta_key = 'wp-approve-user' WHERE user_login LIKE '${ prefix }%' AND meta_value IS NULL" );
				` )
			);
		// Written to the database directly, because hashing a password for each takes long.
		cli.php( `
			global $wpdb;
			for ( $i = 0; $i < 120; $i++ ) {
				$wpdb->insert( $wpdb->users, array( 'user_login' => '${ prefix }' . $i, 'user_nicename' => '${ prefix }' . $i, 'user_email' => '${ prefix }' . $i . '@example.test', 'user_registered' => current_time( 'mysql', true ) ) );
				add_user_meta( $wpdb->insert_id, $wpdb->prefix . 'capabilities', array( 'subscriber' => true ) );
			}
		` );

		try {
			await logIn( page, 'admin', 'password' );
			await page.goto( '/wp-admin/plugins.php' );
			await page.locator( '#deactivate-wp-approve-user' ).click();
			await page.locator( '#activate-wp-approve-user' ).click();
			await expect(
				page.locator( '#deactivate-wp-approve-user' )
			).toBeVisible();
			expect( countWithoutStatus() ).toBeGreaterThan( 0 );

			cli.php(
				`WP_CLI::runcommand( 'cron event run wpau_allowlist_users_cron' );`
			);
			expect( countWithoutStatus() ).toBe( 0 );
		} finally {
			cli.php( `
				global $wpdb;
				$wpdb->query( "DELETE $wpdb->usermeta, $wpdb->users FROM $wpdb->users LEFT JOIN $wpdb->usermeta ON user_id = ID WHERE user_login LIKE '${ prefix }%'" );
			` );
		}
	} );
} );
