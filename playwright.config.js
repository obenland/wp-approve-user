const { defineConfig, devices } = require( '@playwright/test' );

const baseURL = process.env.WP_BASE_URL || 'http://localhost:8888';

module.exports = defineConfig( {
	testDir: './tests/e2e',
	testIgnore: '**/multisite/**',
	fullyParallel: false,
	forbidOnly: !! process.env.CI,
	workers: 1,
	timeout: 60000,
	// WordPress sometimes takes longer than the usual five seconds to answer.
	expect: { timeout: 15000 },
	reporter: process.env.CI
		? [ [ 'github' ], [ 'html', { open: 'never' } ] ]
		: 'list',
	use: {
		baseURL,
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		launchOptions: {
			// Avatars and the donation button must not make a test wait for another server.
			args: [
				'--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
			],
		},
	},
	globalSetup: require.resolve( './tests/e2e/global-setup.js' ),
	projects: [
		{
			name: 'chromium',
			use: { ...devices[ 'Desktop Chrome' ] },
		},
	],
} );
