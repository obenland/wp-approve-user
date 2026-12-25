<?php
/**
 * Handles environments where users can't register.
 *
 * @package WP Approve User
 */

/**
 * Approves users without an approval status when registration gets turned on.
 *
 * @author Konstantin Obenland
 * @since  2.2.0 - 30.03.2013
 * @since  15 Keeps existing approval states.
 *
 * @param bool $new_value New option value.
 * @return bool New option value.
 */
function wpau_whitelist_users( $new_value ) {
	if ( $new_value ) {
		wpau_allowlist_users();
	}

	return $new_value;
}
add_filter( 'pre_update_option_users_can_register', 'wpau_whitelist_users' );

/**
 * Displays an info message to turn on user registration.
 *
 * @author Konstantin Obenland
 * @since  4 - 27.07.2018
 */
function wpau_settings_errors() {
	if ( ! current_user_can( 'manage_options' ) || 0 === stripos( get_current_screen()->id, 'options' ) ) {
		return;
	}

	$url = is_multisite() ? network_admin_url( 'settings.php' ) : admin_url( 'options-general.php' );

	wp_admin_notice(
		sprintf(
			/* translators: Link to options page. */
			__( 'Please <a href="%s">enable user registrations</a> for WP Approve User to work.', 'wp-approve-user' ),
			esc_url( $url )
		),
		array( 'type' => 'info' )
	);
}
add_action( 'all_admin_notices', 'wpau_settings_errors' );
