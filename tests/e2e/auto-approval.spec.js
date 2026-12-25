/**
 * Rule-based auto-approval coverage.
 *
 *  - The spec stores an `email_domain` rule via the plugin option.
 *  - The spec creates users via WP-CLI with matching and non-matching emails.
 *  - The spec invokes the plugin approval logic via `wp eval`.
 *  - The resulting `wp-approve-user` meta is verified via WP-CLI probes.
 *
 * This covers the rule-gated approval behavior, but it does not exercise the
 * browser-based registration flow through `wp-login.php`.
 */
const { test, expect, createCli } = require( './utils' );

const cli = createCli();
const SETTINGS_URL = '/wp-admin/options-general.php?page=wp-approve-user';

test.describe.serial( 'WP Approve User — auto-approval rules', () => {
	test.afterAll( () => cli.setSettings( null ) );

	test( 'admin adds an email_domain rule via the settings page', async ( {
		adminPage: page,
	} ) => {
		await page.goto( SETTINGS_URL );

		await expect(
			page.locator( 'h2', { hasText: 'Approve User Settings' } )
		).toBeVisible();

		// The server always renders at least one blank row; fill it in and save.
		const firstRow = page.locator( '.wpau-auto-approve-rule' ).first();
		await expect( firstRow ).toBeVisible();

		await firstRow
			.locator( 'select' )
			.selectOption( { value: 'email_domain' } );
		await firstRow.locator( 'input[type="text"]' ).fill( 'example.test' );

		await page.locator( '#submit' ).click();

		await expect(
			page.locator( '#setting-error-settings_updated' )
		).toBeVisible();

		// Reload and confirm the stored rule round-trips.
		await page.goto( SETTINGS_URL );
		await expect(
			page
				.locator( '.wpau-auto-approve-rule' )
				.first()
				.locator( 'input[type="text"]' )
		).toHaveValue( 'example.test' );

		// Stored in the canonical shape.
		const stored = JSON.parse(
			cli.php( `echo wp_json_encode( get_option( 'wp-approve-user' ) );` )
		);
		expect( stored ).toBeTruthy();
		expect( stored.auto_approve_rules ).toEqual( [
			{ type: 'email_domain', value: 'example.test' },
		] );
	} );

	for ( const [ kind, domain, status ] of [
		[ 'matching email is auto-approved', 'example.test', 'approved' ],
		[ 'non-matching email stays pending', 'other.test', 'pending' ],
	] ) {
		test( `user registering with ${ kind }`, async () => {
			const username = `wpau-auto-${ Date.now() }`;

			try {
				// WP-CLI may create users, so the rules didn't apply yet.
				cli.createUsers(
					{ [ username ]: 'pending' },
					`
						wp_update_user( array( 'ID' => $ids['${ username }'], 'user_email' => '${ username }@${ domain }' ) );
						Obenland_Wp_Approve_User::get_instance()->auto_approve_user( $ids['${ username }'] );
					`
				);

				expect( cli.getStatuses( [ username ] ) ).toEqual( [ status ] );
			} finally {
				cli.deleteUsers( [ username ] );
			}
		} );
	}
} );
