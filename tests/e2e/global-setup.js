const { storeWpCommand, createCli } = require( './utils' );

module.exports = async function globalSetup() {
	storeWpCommand( 'npx wp-env' );

	const cli = createCli();
	cli.php( `update_option( 'users_can_register', 1 );` );
	cli.storeNews();
};
