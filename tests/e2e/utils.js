/**
 * Helpers shared by the Playwright specs.
 */
const { execFileSync } = require( 'node:child_process' );
const fs = require( 'node:fs' );
const { test: base, expect } = require( '@playwright/test' );

const PASSWORD = 'Correct-Horse-Battery-Staple-1';

/** Test function that records which code of the plugin's scripts ran, for js-coverage.js. */
const test = base.extend( {
	page: async ( { page }, runTest, testInfo ) => {
		const scripts = [];
		const session = await page.context().newCDPSession( page );
		const collect = async () => {
			const { result } = await session.send(
				'Profiler.takePreciseCoverage'
			);
			scripts.push(
				...result.filter( ( { url } ) =>
					url.includes( '/plugins/wp-approve-user/js/' )
				)
			);
		};

		await session.send( 'Profiler.enable' );
		await session.send( 'Profiler.startPreciseCoverage', {
			callCount: true,
			detailed: true,
		} );
		/*
		 * Chromium forgets what ran on a page once the browser leaves it, and takes no commands while
		 * it does. Pausing just before that is the last chance to ask.
		 */
		session.on( 'Debugger.paused', async () => {
			await collect();
			await session.send( 'Debugger.resume' );
		} );
		await session.send( 'Debugger.enable' );
		await page.addInitScript( () =>
			window.addEventListener( 'beforeunload', () => {
				// eslint-disable-next-line no-debugger
				debugger;
			} )
		);
		await runTest( page );
		await collect();
		fs.writeFileSync(
			testInfo.outputPath( 'js-coverage.json' ),
			JSON.stringify( scripts )
		);
	},
} );

/**
 * Builds helpers that set up and inspect one of the wp-env sites through WP-CLI.
 *
 * @param {string} [config] wp-env config file, when it isn't the default one.
 * @return {Object} Helpers.
 */
function createCli( config ) {
	/**
	 * Runs PHP on the site and returns what it echoes.
	 *
	 * The code is base64-encoded, so none of the shells in between interpret it.
	 *
	 * @param {string} code PHP code.
	 * @return {string} Output.
	 */
	function php( code ) {
		const encoded = Buffer.from( code ).toString( 'base64' );
		return execFileSync(
			'npx',
			[
				'wp-env',
				...( config ? [ `--config=${ config }` ] : [] ),
				...[ 'run', 'cli', 'wp', 'eval' ],
				`eval(base64_decode('${ encoded }'));`,
			],
			{ stdio: [ 'ignore', 'pipe', 'inherit' ] }
		)
			.toString()
			.trim();
	}

	const quote = ( value ) =>
		`json_decode(base64_decode('${ Buffer.from(
			JSON.stringify( value )
		).toString( 'base64' ) }'), true)`;

	return {
		php,

		/** Stores the news that the settings page shows, so no test waits for the live feed. */
		storeNews() {
			php( `
				require_once WP_PLUGIN_DIR . '/wp-approve-user/tests/fixtures/news-feed.php';
				wpau_store_news_feed( '<item><title>Test post</title><link>https://example.org/post/#more</link></item>' );
			` );
		},

		/**
		 * Creates subscribers.
		 *
		 * @param {Object} users Approval status by username, null for none. `registered:`
		 *                       in front marks the user as a new registration.
		 */
		createUsers( users ) {
			php( `
				foreach ( ${ quote( users ) } as $login => $status ) {
					$id = wp_insert_user( array(
						'user_login' => $login,
						'user_email' => $login . '@example.test',
						'user_pass'  => '${ PASSWORD }',
						'role'       => 'subscriber',
					) );
					foreach ( array( '', '-new-registration', '-mail-sent' ) as $key ) {
						delete_user_meta( $id, 'wp-approve-user' . $key );
					}
					if ( $status ) {
						update_user_meta( $id, 'wp-approve-user', str_replace( 'registered:', '', $status ) );
					}
					if ( 0 === strpos( (string) $status, 'registered:' ) ) {
						update_user_meta( $id, 'wp-approve-user-new-registration', true );
					}
				}
				delete_site_option( 'wpau_captured_mail' );
			` );
		},

		/**
		 * Deletes users, including those who no longer exist.
		 *
		 * @param {string[]} logins Usernames.
		 */
		deleteUsers( logins ) {
			php( `
				require_once ABSPATH . 'wp-admin/includes/user.php';
				require_once ABSPATH . 'wp-admin/includes/ms.php';
				foreach ( ${ quote( logins ) } as $login ) {
					$user = get_user_by( 'login', $login );
					if ( $user ) {
						is_multisite() ? wpmu_delete_user( $user->ID ) : wp_delete_user( $user->ID );
					}
				}
			` );
		},

		/**
		 * Returns the stored approval status of users.
		 *
		 * @param {string[]} logins Usernames.
		 * @return {string[]} Statuses in the same order.
		 */
		getStatuses( logins ) {
			return JSON.parse(
				php( `
					echo wp_json_encode( array_map( function ( $login ) {
						return Obenland_Wp_Approve_User::read_status_raw( get_user_by( 'login', $login )->ID );
					}, ${ quote( logins ) } ) );
				` )
			);
		},

		/**
		 * Replaces the plugin settings.
		 *
		 * @param {Object|null} settings Settings that differ from “all emails off, no rules”,
		 *                               or null to delete the option.
		 */
		setSettings( settings ) {
			php(
				settings
					? `update_site_option( 'wp-approve-user', ${ quote( {
							'wpau-approve-email': '',
							'wpau-unapprove-email': '',
							auto_approve_rules: [],
							...settings,
						} ) } );`
					: `delete_site_option( 'wp-approve-user' ); delete_option( 'wp-approve-user' );`
			);
		},

		/**
		 * Returns the emails sent to an address since users were last created.
		 *
		 * @param {string} address Email address.
		 * @return {Object[]} Emails with `subject` and `message`.
		 */
		getMails( address ) {
			return JSON.parse(
				php(
					`echo wp_json_encode( get_site_option( 'wpau_captured_mail', array() ) );`
				)
			).filter( ( mail ) => mail.to.includes( address ) );
		},
	};
}

/**
 * Clicks something that leads to another page and waits for that page.
 *
 * @param {import('@playwright/test').Locator} target Link or button.
 */
async function clickAndLoad( target ) {
	await Promise.all( [
		target.page().waitForEvent( 'load' ),
		target.click(),
	] );
}

/**
 * Submits the login form.
 *
 * @param {import('@playwright/test').Page} page     Page.
 * @param {string}                          username Username.
 * @param {string}                          password Password.
 */
async function logIn( page, username, password = PASSWORD ) {
	await page.goto( '/wp-login.php' );
	// Core moves the focus after a delay, which could redirect what gets filled in.
	await expect( page.locator( '#loginform input:focus' ) ).toBeVisible();
	await page.locator( '#user_login' ).fill( username );
	await page.locator( '#user_pass' ).fill( password );
	await clickAndLoad( page.locator( '#wp-submit' ) );
}

/**
 * Submits the registration form.
 *
 * @param {import('@playwright/test').Page} page     Page.
 * @param {string}                          username Username, also used for the email address.
 */
async function register( page, username ) {
	await page.goto( '/wp-login.php?action=register' );
	await expect( page.locator( '#user_login' ) ).toBeFocused();
	await page.locator( '#user_login' ).fill( username );
	await page.locator( '#user_email' ).fill( `${ username }@example.test` );
	await clickAndLoad( page.locator( '#wp-submit' ) );
}

/**
 * Clicks a row action on a users screen.
 *
 * @param {import('@playwright/test').Page} page     Page.
 * @param {string}                          username Username.
 * @param {string}                          selector Selector of the link in the user's row.
 */
async function clickRowAction( page, username, selector ) {
	const row = page.locator( '#the-list tr', { hasText: username } );
	await row.hover();
	await clickAndLoad( row.locator( selector ) );
}

module.exports = {
	test,
	expect,
	PASSWORD,
	createCli,
	logIn,
	register,
	clickRowAction,
};
