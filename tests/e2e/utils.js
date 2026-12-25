/**
 * Helpers shared by the Playwright specs.
 */
const { execSync } = require( 'node:child_process' );
const fs = require( 'node:fs' );
const { test: base, expect } = require( '@playwright/test' );

const PASSWORD = 'Correct-Horse-Battery-Staple-1';

/**
 * Records which code of the plugin's scripts runs on a page, for js-coverage.js.
 *
 * @param {import('@playwright/test').Page}     page     Page.
 * @param {import('@playwright/test').TestInfo} testInfo Test that uses the page.
 * @param {(page: Object) => Promise<void>}     runTest  Runs the test.
 */
async function recordCoverage( page, testInfo, runTest ) {
	const scripts = [];
	const session = await page.context().newCDPSession( page );
	const collect = async () => {
		const { result } = await session.send( 'Profiler.takePreciseCoverage' );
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
	fs.appendFileSync(
		testInfo.outputPath( 'js-coverage.jsonl' ),
		scripts
			.map( ( script ) => `${ JSON.stringify( script ) }\n` )
			.join( '' )
	);
}

/**
 * Test function with a page of a visitor (`page`), and one of a signed-in admin (`adminPage`).
 *
 * All tests share the admin's session, so that the browser loads the files of wp-admin only once.
 */
const test = base.extend( {
	/** Whether to record which code of the plugin's scripts runs. That takes time on each page. */
	jsCoverage: [ false, { option: true } ],

	page: ( { page, jsCoverage }, runTest, testInfo ) =>
		jsCoverage
			? recordCoverage( page, testInfo, runTest )
			: runTest( page ),

	adminContext: [
		async ( { browser }, runTests, { project } ) => {
			const context = await browser.newContext( project.use );
			await signIn( context, 'admin', 'password' );
			await runTests( context );
			await context.close();
		},
		{ scope: 'worker' },
	],

	adminPage: async ( { adminContext, jsCoverage }, runTest, testInfo ) => {
		const page = await adminContext.newPage();
		await ( jsCoverage
			? recordCoverage( page, testInfo, runTest )
			: runTest( page ) );
		await page.close();
	},
} );

/**
 * Looks up the container with WP-CLI and stores the command that runs it, for `createCli()`.
 *
 * Going through `wp-env run` each time would ask api.wordpress.org for the latest version, and fail
 * without an answer.
 *
 * @param {string} wpEnv Command that runs wp-env for the site.
 */
function storeWpCommand( wpEnv ) {
	const container = execSync( `${ wpEnv } run cli hostname` )
		.toString()
		.trim();
	// Keeping the compiled PHP between commands halves their time.
	process.env.WP_COMMAND = `docker exec ${ container } php -d opcache.enable_cli=1 -d opcache.file_cache=/tmp -d opcache.file_cache_only=1 /usr/local/bin/wp`;
}

/**
 * Builds helpers that set up and inspect the site through WP-CLI.
 *
 * @return {Object} Helpers.
 */
function createCli() {
	/**
	 * Runs PHP on the site and returns what it echoes.
	 *
	 * The code is base64-encoded, so the shell doesn't interpret it.
	 *
	 * @param {string} code PHP code.
	 * @return {string} Output.
	 */
	function php( code ) {
		const encoded = Buffer.from( code ).toString( 'base64' );
		return execSync(
			`${ process.env.WP_COMMAND } eval "eval(base64_decode('${ encoded }'));"`,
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
		 * Creates subscribers and forgets the emails sent so far.
		 *
		 * @param {Object} users Approval status by username, null for none. `registered:`
		 *                       in front marks the user as a new registration.
		 * @param {string} code  PHP code to run afterwards. `$ids` has the user IDs by username.
		 * @return {string} Output of the code.
		 */
		createUsers( users, code = '' ) {
			return php( `
				// Most of the time would go into making the password safe.
				add_filter( 'wp_hash_password_options', fn() => array( 'cost' => 4 ) );
				$ids = array();
				foreach ( ${ quote( users ) } as $login => $status ) {
					$id = wp_insert_user( array(
						'user_login' => $login,
						'user_email' => $login . '@example.test',
						'user_pass'  => '${ PASSWORD }',
						'role'       => 'subscriber',
					) );
					$ids[ $login ] = $id;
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
				${ code }
			` );
		},

		/**
		 * Stores approval statuses and approves everyone else who is pending, such as users left
		 * over from other tests, so that lists of pending users only show the given ones.
		 *
		 * @param {Object} users Approval status by username.
		 */
		setStatuses( users ) {
			php( `
				foreach ( get_users( array( 'blog_id' => 0, 'meta_key' => 'wp-approve-user', 'meta_value' => 'pending' ) ) as $user ) {
					update_user_meta( $user->ID, 'wp-approve-user', 'approved' );
				}
				foreach ( ${ quote( users ) } as $login => $status ) {
					update_user_meta( get_user_by( 'login', $login )->ID, 'wp-approve-user', $status );
				}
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
						// Reading all meta at once skips the plugin's translation of the status.
						return get_user_meta( get_user_by( 'login', $login )->ID )['wp-approve-user'][0] ?? '';
					}, ${ quote( logins ) } ) );
				` )
			);
		},

		/**
		 * Replaces the plugin settings and forgets the emails sent so far.
		 *
		 * @param {Object|null} settings Settings that differ from “all emails off, no rules”,
		 *                               or null to delete the option.
		 */
		setSettings( settings ) {
			const value = settings && {
				'wpau-approve-email': '',
				'wpau-unapprove-email': '',
				auto_approve_rules: [],
				...settings,
			};
			php( `
				delete_site_option( 'wpau_captured_mail' );
				delete_site_option( 'wp-approve-user' );
				delete_option( 'wp-approve-user' );
				$settings = ${ quote( value ) };
				if ( $settings ) {
					update_site_option( 'wp-approve-user', $settings );
				}
			` );
		},

		/**
		 * Returns the emails sent to an address since users were created or settings replaced.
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
 * Signs in without a page, for tests that aren't about the login itself.
 *
 * @param {import('@playwright/test').BrowserContext} context  Browser context.
 * @param {string}                                    username Username.
 * @param {string}                                    password Password.
 */
async function signIn( context, username, password = PASSWORD ) {
	const response = await context.request.post( '/wp-login.php', {
		form: { log: username, pwd: password },
		maxRedirects: 0,
	} );
	expect( response.status(), `Status after signing in ${ username }` ).toBe(
		302
	);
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
	storeWpCommand,
	createCli,
	signIn,
	logIn,
	register,
	clickRowAction,
};
