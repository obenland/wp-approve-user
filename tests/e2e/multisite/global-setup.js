const { storeWpCommand, createCli } = require( '../utils' );

module.exports = async function globalSetup() {
	storeWpCommand( 'npx wp-env --config=.wp-env.multisite.json' );

	const cli = createCli();
	cli.php( `
		// The plugin only loads while registration is open. Core derives the site option from the
		// network's, but only if the site option exists.
		update_site_option( 'registration', 'user' );
		add_option( 'users_can_register', 0 );

		// The network settings only exist under network activation.
		require_once ABSPATH . 'wp-admin/includes/plugin.php';
		activate_plugin( 'wp-approve-user/wp-approve-user.php', '', true );

		if ( ! get_id_from_blogname( 'sub' ) ) {
			wpmu_create_blog( get_network()->domain, '/sub/', 'Sub Site', 1 );
		}
	` );
	cli.storeNews();
};
