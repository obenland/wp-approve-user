/**
 * Settings page coverage.
 *
 * approve-user.spec.js already smoke-tests that the settings page renders and
 * that the approve-email textarea persists. This spec adds:
 *
 *   - All four fields are present.
 *   - Saving persists every field.
 *   - Placeholder help text mentions the documented tokens.
 *   - When "Send Approve Email" is enabled, approving a user actually sets
 *     the wp-approve-user-mail-sent meta (the most reliable signal that the
 *     wp_mail() call ran without standing up a mail server).
 */
const { test, expect, createCli } = require( './utils' );

const cli = createCli();
const SETTINGS_URL = '/wp-admin/options-general.php?page=wp-approve-user';

test.describe( 'WP Approve User — settings page rendering', () => {
	test( 'renders all four fields and the placeholder help text', async ( {
		adminPage: page,
	} ) => {
		await page.goto( SETTINGS_URL );

		await expect(
			page.locator( 'h2', { hasText: 'Approve User Settings' } )
		).toBeVisible();

		await expect(
			page.locator( '#wpau-send-approve-email' )
		).toBeVisible();
		await expect( page.locator( '#wpau-approve-email' ) ).toBeVisible();
		await expect(
			page.locator( '#wpau-send-unapprove-email' )
		).toBeVisible();
		await expect( page.locator( '#wpau-unapprove-email' ) ).toBeVisible();

		// section_description_cb() lists the placeholder tokens as <code>
		// elements inside the section description (immediately after the
		// "Email contents" heading and before the form table).
		const wrap = page.locator( '.wrap' );
		await expect(
			wrap.locator( 'code', { hasText: /^USERNAME$/ } )
		).toHaveCount( 1 );
		await expect(
			wrap.locator( 'code', { hasText: /^BLOG_TITLE$/ } )
		).toHaveCount( 1 );
		await expect(
			wrap.locator( 'code', { hasText: /^BLOG_URL$/ } )
		).toHaveCount( 1 );
		await expect(
			wrap.locator( 'code', { hasText: /^LOGINLINK$/ } )
		).toHaveCount( 1 );
	} );
} );

test.describe( 'WP Approve User — support the author', () => {
	test( 'the Plugins screen links to the donation page', async ( {
		adminPage: page,
	} ) => {
		await page.goto( '/wp-admin/plugins.php' );
		await expect(
			page
				.getByRole( 'row', { name: /WP Approve User/ } )
				.getByRole( 'link', { name: 'Donate' } )
		).toHaveAttribute(
			'href',
			/^https:\/\/www\.paypal\.com\/.*hosted_button_id=G65Y5CM3HVRNY/
		);
	} );

	test( 'the settings page has a donation box and the latest news', async ( {
		adminPage: page,
	} ) => {
		await page.goto( SETTINGS_URL );

		await expect(
			page.getByRole( 'heading', { name: 'Help spread the word!' } )
		).toBeVisible();
		await expect( page.locator( '#side-info-column' ) ).toContainText(
			'All donations are used to improve WP Approve User'
		);

		// The global setup stores this post.
		await expect(
			page.getByRole( 'heading', { name: 'News from Konstantin' } )
		).toBeVisible();
		await expect(
			page.getByRole( 'link', { name: 'Test post' } )
		).toHaveAttribute( 'href', /^https:\/\/example\.org\/post\/#utm_/ );
	} );
} );

test.describe.serial( 'WP Approve User — settings persistence', () => {
	test.afterAll( () => cli.setSettings( null ) );

	test( 'saving persists all four fields', async ( { adminPage: page } ) => {
		await page.goto( SETTINGS_URL );

		const approveBody = `Approved USERNAME for BLOG_TITLE — visit BLOG_URL or login at LOGINLINK.`;
		const unapproveBody = `Sorry USERNAME, your registration for BLOG_TITLE was declined.`;

		await page.locator( '#wpau-send-approve-email' ).check();
		await page.locator( '#wpau-approve-email' ).fill( approveBody );
		await page.locator( '#wpau-send-unapprove-email' ).check();
		await page.locator( '#wpau-unapprove-email' ).fill( unapproveBody );

		await page.locator( '#submit' ).click();
		await expect(
			page.locator( '#setting-error-settings_updated' )
		).toBeVisible();

		// Reload the page and confirm every field round-tripped.
		await page.goto( SETTINGS_URL );
		await expect(
			page.locator( '#wpau-send-approve-email' )
		).toBeChecked();
		await expect(
			page.locator( '#wpau-send-unapprove-email' )
		).toBeChecked();
		await expect( page.locator( '#wpau-approve-email' ) ).toHaveValue(
			approveBody
		);
		await expect( page.locator( '#wpau-unapprove-email' ) ).toHaveValue(
			unapproveBody
		);
	} );
} );

test.describe.serial( 'WP Approve User — approval email dispatch flag', () => {
	const stamp = Date.now();
	const username = `wpau-mail-${ stamp }`;

	test.beforeAll( () => {
		// The body exercises every placeholder.
		cli.setSettings( {
			'wpau-send-approve-email': true,
			'wpau-send-unapprove-email': true,
			'wpau-approve-email':
				'Hi USERNAME, welcome to BLOG_TITLE (BLOG_URL). Login: LOGINLINK',
			'wpau-unapprove-email':
				'Sorry USERNAME, your BLOG_TITLE registration was declined.',
		} );
		cli.createUsers( { [ username ]: 'pending' } );
	} );

	test.afterAll( () => {
		cli.deleteUsers( [ username ] );
		cli.setSettings( null );
	} );

	test( 'approving with email enabled sends mail and sets the mail-sent meta', async () => {
		// We exercise the wpau_approve action programmatically and stub
		// wp_mail() via pre_wp_mail so we don't depend on the wp-env mail
		// transport actually being able to deliver. The stub captures the
		// recipient and subject, and short-circuits to a successful return,
		// which is what makes the plugin set wp-approve-user-mail-sent.
		const [ sent, to, body ] = JSON.parse(
			cli.php( `
				add_filter( 'pre_wp_mail', function ( $null, $atts ) {
					update_option( 'wpau_test_last_mail_to', is_array( $atts['to'] ) ? $atts['to'][0] : $atts['to'] );
					update_option( 'wpau_test_last_mail_subject', $atts['subject'] );
					update_option( 'wpau_test_last_mail_body', $atts['message'] );
					return true;
				}, 10, 2 );
				$id = get_user_by( 'login', '${ username }' )->ID;
				update_user_meta( $id, 'wp-approve-user', 'approved' );
				do_action( 'wpau_approve', $id );
				echo wp_json_encode( array(
					get_user_meta( $id, 'wp-approve-user-mail-sent', true ),
					get_option( 'wpau_test_last_mail_to' ),
					get_option( 'wpau_test_last_mail_body' ),
				) );
				delete_option( 'wpau_test_last_mail_to' );
				delete_option( 'wpau_test_last_mail_subject' );
				delete_option( 'wpau_test_last_mail_body' );
			` )
		);

		// Plugin should have flipped the mail-sent meta now that wp_mail()
		// returned true via our stub.
		expect( sent ).toBe( '1' );

		// And the recipient + a placeholder-substituted body should be
		// recorded.
		expect( to ).toBe( `${ username }@example.test` );
		expect( body ).toContain( username );
		expect( body ).not.toContain( 'USERNAME' );
	} );
} );
