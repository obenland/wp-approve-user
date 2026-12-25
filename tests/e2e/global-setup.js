const { execSync } = require( 'node:child_process' );
const { createCli } = require( './utils' );

module.exports = async function globalSetup() {
	/*
	 * Specs run WP-CLI in the container, because each `wp-env run` asks api.wordpress.org for the
	 * latest version, and fails without an answer.
	 */
	const container = execSync( 'npx wp-env run cli hostname' )
		.toString()
		.trim();
	process.env.WP_COMMAND = `docker exec ${ container } wp`;

	const cli = createCli();
	cli.php( `update_option( 'users_can_register', 1 );` );
	cli.storeNews();
};
