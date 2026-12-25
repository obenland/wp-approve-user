/**
 * Editing auto-approval rules on the settings page, and what the first save stores.
 */
const { test, expect, createCli } = require( './utils' );

const cli = createCli();

test.use( { jsCoverage: true } );

const SETTINGS_URL = '/wp-admin/options-general.php?page=wp-approve-user';

test.describe( 'WP Approve User — auto-approval rule editor', () => {
	test.beforeEach( async ( { adminPage: page } ) => {
		cli.setSettings( null );
		await page.goto( SETTINGS_URL );
	} );

	test.afterAll( () => cli.setSettings( null ) );

	test( 'the first save keeps emails off that were left unchecked', async ( {
		adminPage: page,
	} ) => {
		await expect( page.locator( 'body' ) ).toContainText(
			'Send email when an unapproved registration is deleted.'
		);
		await page.locator( '#wpau-send-approve-email' ).uncheck();
		await page.locator( '#wpau-send-unapprove-email' ).uncheck();
		await page.locator( '#submit' ).click();
		await expect(
			page.locator( '#setting-error-settings_updated' )
		).toHaveCount( 1 );

		await page.goto( SETTINGS_URL );
		await expect(
			page.locator( '#wpau-send-approve-email' )
		).not.toBeChecked();
		await expect(
			page.locator( '#wpau-send-unapprove-email' )
		).not.toBeChecked();
	} );

	test( 'rules can be added and removed before saving', async ( {
		adminPage: page,
	} ) => {
		const rows = page.locator( '.wpau-auto-approve-rule' );
		const add = page.locator( 'button[name="wpau_auto_approve_add_row"]' );
		const type = ( row ) => row.locator( '.wpau-auto-approve-rule-type' );
		const value = ( row ) => row.locator( '.wpau-auto-approve-rule-value' );

		await expect( rows ).toHaveCount( 1 );
		await value( rows.nth( 0 ) ).fill( 'example.test' );

		await add.click();
		await expect( value( rows.nth( 1 ) ) ).toBeFocused();
		await expect( value( rows.nth( 1 ) ) ).toHaveValue( '' );
		await value( rows.nth( 1 ) ).fill( 'removed.test' );

		await add.click();
		const domainPlaceholder = await value( rows.nth( 2 ) ).getAttribute(
			'placeholder'
		);
		await type( rows.nth( 2 ) ).selectOption( 'ip_range' );
		await expect( value( rows.nth( 2 ) ) ).not.toHaveAttribute(
			'placeholder',
			domainPlaceholder
		);
		await value( rows.nth( 2 ) ).fill( '192.0.2.0/24' );

		await rows.nth( 1 ).locator( '.wpau-remove-auto-approve-rule' ).click();
		await expect( rows ).toHaveCount( 2 );

		await page.locator( '#submit' ).click();
		await expect(
			page.locator( '#setting-error-settings_updated' )
		).toBeVisible();

		expect(
			JSON.parse(
				cli.php(
					`echo wp_json_encode( get_option( 'wp-approve-user' )['auto_approve_rules'] );`
				)
			)
		).toEqual( [
			{ type: 'email_domain', value: 'example.test' },
			{ type: 'ip_range', value: '192.0.2.0/24' },
		] );
	} );

	test( 'removing the only rule clears it', async ( { adminPage: page } ) => {
		const row = page.locator( '.wpau-auto-approve-rule' );
		const value = row.locator( 'input[type="text"]' );
		await value.fill( 'example.test' );
		await value.click();
		await expect( value ).toHaveValue( 'example.test' );

		await row.locator( '.wpau-remove-auto-approve-rule' ).click();
		await expect( row ).toHaveCount( 1 );
		await expect( value ).toHaveValue( '' );
	} );

	test( 'the editor works when another plugin changes the fields', async ( {
		adminPage: page,
	} ) => {
		const rows = page.locator( '.wpau-auto-approve-rule' );
		const add = page.locator( 'button[name="wpau_auto_approve_add_row"]' );

		// Without rule types, there is no example to show in the field either.
		const type = rows.locator( '.wpau-auto-approve-rule-type' );
		await type.evaluate( ( select ) => {
			select.replaceChildren();
			select.dispatchEvent( new Event( 'change', { bubbles: true } ) );
		} );
		await expect(
			rows.locator( '.wpau-auto-approve-rule-value' )
		).toHaveAttribute( 'placeholder', '' );
		await rows.evaluate(
			( row ) => ( row.querySelector( 'input' ).placeholder = 'Example' )
		);
		await add.click();
		await expect(
			rows.nth( 1 ).locator( '.wpau-auto-approve-rule-value' )
		).toHaveAttribute( 'placeholder', '' );

		// A row without a text field doesn't affect the numbers of new rows.
		await rows
			.first()
			.locator( 'input' )
			.evaluate( ( input ) => input.remove() );
		await add.click();
		await expect( rows ).toHaveCount( 3 );

		// New rows are copies, so there are none without a row to copy.
		await rows.evaluateAll( ( all ) =>
			all.forEach( ( row ) => row.remove() )
		);
		await add.click();
		await expect( rows ).toHaveCount( 0 );
	} );

	test( 'an invalid rule is ignored with a notice', async ( {
		adminPage: page,
	} ) => {
		await page
			.locator( '.wpau-auto-approve-rule-value' )
			.fill( 'not a domain' );
		await page.locator( '#submit' ).click();

		await expect(
			page.locator( '.notice', { hasText: 'not a domain' } )
		).toContainText( 'rules were ignored' );
		await expect(
			page.locator( '.wpau-auto-approve-rule-value' )
		).toHaveValue( '' );
	} );
} );
