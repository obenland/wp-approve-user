/**
 * The plugin's scripts on pages where another plugin removed the widget or moved the notice.
 */
const { test, expect } = require( './utils' );

test( 'the scripts do nothing on pages without their elements', async ( {
	page,
} ) => {
	const errors = [];
	page.on( 'pageerror', ( error ) => errors.push( error.message ) );

	await page.goto( '/wp-login.php' );
	await page.setContent(
		[ 'auto-approval-rules', 'dashboard-widget', 'from-address-hint' ]
			.map(
				( name ) =>
					`<script src="/wp-content/plugins/wp-approve-user/js/${ name }.js"></script>`
			)
			.join( '' )
	);

	expect( errors ).toEqual( [] );
} );
