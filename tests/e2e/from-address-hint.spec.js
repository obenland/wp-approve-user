/**
 * "Change From Address" hint coverage.
 *
 * A dismissible admin notice at the top of the Approve User settings page
 * points admins at the companion "Change From Address" plugin when they want
 * to customize the sender of approval emails. This spec verifies:
 *
 *   - The hint links the companion plugin's name to core's plugin-information
 *     modal (or a one-click activate link when it's installed), alongside
 *     core's × dismiss control, when the companion plugin isn't active.
 *   - Dismissing via the × hides the hint and the dismissal persists across
 *     reloads (recorded in the background by the hint script).
 *
 * The dismissal is recorded in per-user meta, so the spec resets that meta
 * before and after to stay independent of run order.
 */
const { execSync } = require( 'node:child_process' );
const { test, expect, logIn } = require( './utils' );

function wp( args ) {
	return execSync( `${ process.env.WP_COMMAND } ${ args }`, {
		stdio: [ 'ignore', 'pipe', 'inherit' ],
	} )
		.toString()
		.trim();
}

function resetDismissal() {
	try {
		wp(
			'user meta delete admin wp-approve-user-from-address-hint-dismissed'
		);
	} catch {
		// Best-effort cleanup: wp-cli exits non-zero when the meta key isn't
		// set, which is the expected case on a clean run.
	}
}

const SETTINGS_URL = '/wp-admin/options-general.php?page=wp-approve-user';

test.describe.serial( 'WP Approve User — Change From Address hint', () => {
	test.beforeAll( resetDismissal );
	test.afterAll( resetDismissal );

	test( 'links the plugin name to the info modal with a dismiss control', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( SETTINGS_URL );

		const hint = page.locator( '.wpau-from-address-hint' );
		await expect( hint ).toBeVisible();
		await expect( hint ).toContainText( 'Change From Address' );

		// The companion plugin isn't installed, so the plugin name links to
		// core's plugin-information modal for the change-from-address slug.
		const modalLink = hint.locator( 'a.open-plugin-details-modal' );
		await expect( modalLink ).toBeVisible();
		await expect( modalLink ).toHaveAttribute(
			'href',
			/tab=plugin-information&.*plugin=change-from-address/
		);

		// With JavaScript on, core's × button is the dismiss control and the
		// no-JS text link is hidden by the hint script.
		await expect( hint.locator( 'button.notice-dismiss' ) ).toBeVisible();
		await expect(
			hint.locator( 'a.wpau-dismiss-from-address-hint' )
		).toBeHidden();
	} );

	test( 'dismissing via the × persists across reloads', async ( {
		page,
	} ) => {
		await logIn( page, 'admin', 'password' );
		await page.goto( SETTINGS_URL );

		const hint = page.locator( '.wpau-from-address-hint' );

		// The × saves the dismissal in the background; make sure that request was sent before reloading.
		const dismissed = page.waitForRequest( ( request ) =>
			request.url().includes( 'wpau_dismiss_from_address_hint' )
		);
		await hint.locator( 'button.notice-dismiss' ).click();
		await dismissed;

		await expect( hint ).toHaveCount( 0 );

		// And it stays gone on a fresh load, once the server handled the request.
		await expect( async () => {
			await page.goto( SETTINGS_URL );
			await expect( hint ).toHaveCount( 0, { timeout: 500 } );
		} ).toPass();
	} );

	test( 'dismissing also works in browsers that block beacons', async ( {
		page,
	} ) => {
		resetDismissal();
		await page.addInitScript( () => {
			delete window.Navigator.prototype.sendBeacon;
		} );
		const errors = [];
		page.on( 'pageerror', ( error ) => errors.push( error.message ) );

		await logIn( page, 'admin', 'password' );
		await page.goto( SETTINGS_URL );
		const hint = page.locator( '.wpau-from-address-hint' );
		const isDismissal = ( request ) =>
			request.url().includes( 'wpau_dismiss_from_address_hint' );

		// Clicking the text dismisses nothing.
		await hint.getByText( 'To send approval emails' ).click( {
			position: { x: 1, y: 1 },
		} );
		await expect( hint ).toBeVisible();

		// When the request fails, the hint comes back.
		await page.route(
			'**wpau_dismiss_from_address_hint**',
			( route ) => route.abort(),
			{ times: 1 }
		);
		await Promise.all( [
			page.waitForEvent( 'requestfailed', isDismissal ),
			hint.getByRole( 'button', { name: /Dismiss/ } ).click(),
		] );
		await page.reload();
		await expect( hint ).toBeVisible();
		expect( errors ).toEqual( [] );

		await Promise.all( [
			page.waitForEvent( 'requestfinished', isDismissal ),
			hint.getByRole( 'button', { name: /Dismiss/ } ).click(),
		] );
		await page.reload();
		await expect( hint ).toHaveCount( 0 );
	} );
} );
