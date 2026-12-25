/**
 * The plugin's scripts on pages where another plugin removed or moved what they work with.
 */
const { test, expect } = require( './utils' );

test.use( { jsCoverage: true } );

/** Scripts of the plugin, without their extension. */
const NAMES = [
	'auto-approval-rules',
	'dashboard-widget',
	'from-address-hint',
];

/**
 * Replaces the page's content and runs the plugin's scripts on it.
 *
 * @param {import('@playwright/test').Page} page Page.
 * @param {string}                          html Content.
 * @return {Promise<void>}
 */
const loadScripts = ( page, html ) =>
	page.setContent(
		html +
			NAMES.map(
				( name ) =>
					`<script src="/wp-content/plugins/wp-approve-user/js/${ name }.js"></script>`
			).join( '' )
	);

for ( const [ missing, html ] of [
	[ 'elements', '' ],
	[
		'elements’ contents',
		`<div id="wpau_pending_users"></div>
		<div class="wpau-auto-approve-rules"></div>
		<div class="wpau-from-address-hint"></div>`,
	],
] ) {
	test( `the scripts do nothing on pages without their ${ missing }`, async ( {
		page,
	} ) => {
		const errors = [];
		page.on( 'pageerror', ( error ) => errors.push( error.message ) );

		await page.goto( '/wp-login.php' );
		await loadScripts( page, html );

		expect( errors ).toEqual( [] );
	} );
}

test( 'the text link of the hint is hidden without a paragraph around it', async ( {
	page,
} ) => {
	await page.goto( '/wp-login.php' );
	await loadScripts(
		page,
		'<div class="wpau-from-address-hint"><a class="wpau-dismiss-from-address-hint" href="/">Dismiss</a></div>'
	);

	await expect( page.getByText( 'Dismiss' ) ).toBeHidden();
} );
