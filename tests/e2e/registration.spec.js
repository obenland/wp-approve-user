/**
 * Registration flow coverage.
 *
 * approve-user.spec.js already verifies that the registration form lands a
 * fresh user in the pending bucket. This spec adds:
 *
 *   - the wp-approve-user-new-registration meta is also set,
 *   - the post-registration message tells the user to wait for approval,
 *   - deleting an unapproved new registration triggers the unapprove email
 *     code path. We assert by using a `wp eval` call to add a `pre_wp_mail`
 *     filter that records the most recent recipient into an option, so the
 *     test can verify `wp_mail()` was reached without a real SMTP round-trip.
 */
const { test, expect, createCli } = require( './utils' );

const cli = createCli();

test.describe( 'WP Approve User — registration meta and message', () => {
	test( 'fresh registration sets the new-registration meta and shows approval message', async ( {
		page,
	} ) => {
		const username = `wpau-reg-${ Date.now() }`;

		try {
			await page.goto( '/wp-login.php?action=register' );
			await page.locator( '#user_login' ).fill( username );
			await page
				.locator( '#user_email' )
				.fill( `${ username }@example.test` );
			await page.locator( '#wp-submit' ).click();

			// wp_login_errors() rewrites the "registered" message into one that
			// mentions approval.
			await expect( page.locator( '#login .message' ) ).toContainText(
				'once your registration is approved'
			);

			// user_register() drops both the status and the new-registration
			// flag onto the user.
			expect(
				JSON.parse(
					cli.php( `
						$meta = get_user_meta( get_user_by( 'login', '${ username }' )->ID );
						echo wp_json_encode( array( $meta['wp-approve-user'], $meta['wp-approve-user-new-registration'] ) );
					` )
				)
			).toEqual( [ [ 'pending' ], [ '1' ] ] );
		} finally {
			cli.deleteUsers( [ username ] );
		}
	} );
} );

test.describe
	.serial( 'WP Approve User — delete_user triggers unapprove email path', () => {
	const stamp = Date.now();
	const username = `wpau-del-${ stamp }`;

	test.beforeAll( () => {
		cli.setSettings( {
			'wpau-send-unapprove-email': true,
			'wpau-unapprove-email':
				'Hi USERNAME, your registration was declined.',
		} );
		// Deleting a new registration that was turned down sends the email.
		cli.createUsers( { [ username ]: 'registered:unapproved' } );
	} );

	test.afterAll( () => {
		cli.deleteUsers( [ username ] );
		cli.setSettings( null );
	} );

	test( 'deleting an unapproved new registration calls wp_mail()', async () => {
		/*
		 * Stubs wp_mail() with a closure that stores the recipient in an option. The filter only
		 * lives as long as this command.
		 */
		expect(
			cli.php( `
				add_filter( 'pre_wp_mail', function ( $null, $atts ) {
					update_option( 'wpau_test_last_mail_to', is_array( $atts['to'] ) ? $atts['to'][0] : $atts['to'] );
					return true;
				}, 10, 2 );
				require_once ABSPATH . 'wp-admin/includes/user.php';
				wp_delete_user( get_user_by( 'login', '${ username }' )->ID );
				echo get_option( 'wpau_test_last_mail_to' );
				delete_option( 'wpau_test_last_mail_to' );
			` )
		).toBe( `${ username }@example.test` );
	} );
} );
