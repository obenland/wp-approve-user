<?php
/**
 * WordPress Abilities API integration.
 *
 * Registers `wp-approve-user/get-pending-users`, `wp-approve-user/approve` and
 * `wp-approve-user/unapprove` abilities so third parties (plugins, agents, REST
 * clients) can find users waiting for approval and flip a user's approval state
 * through the core Abilities API shipped in WordPress 6.9.
 *
 * See https://developer.wordpress.org/news/2025/11/introducing-the-wordpress-abilities-api/
 *
 * @package WP Approve User
 */

/**
 * Registers the category the plugin's abilities live under.
 *
 * @since 13
 */
function wpau_register_ability_categories() {
	wp_register_ability_category(
		'user-management',
		array(
			'label'       => 'User management',
			'description' => 'Abilities for managing users and their access.',
		)
	);
}
add_action( 'wp_abilities_api_categories_init', 'wpau_register_ability_categories' );

/**
 * Registers the plugin's abilities with the core registry.
 *
 * @since 13
 * @since 17 Added `wp-approve-user/get-pending-users` and made all abilities public.
 */
function wpau_register_abilities() {
	wp_register_ability(
		'wp-approve-user/get-pending-users',
		array(
			'label'               => 'Get pending users',
			'description'         => 'Lists the users who are waiting for approval, newest first. Covers the current site, or the entire network for people who can manage network users.',
			'category'            => 'user-management',
			'input_schema'        => array(
				'type'                 => 'object',
				'properties'           => array(
					'page'     => array(
						'type'        => 'integer',
						'description' => 'The page of results to return. Users leave the list once approved or unapproved, so request page 1 again after changing any.',
						'minimum'     => 1,
						'default'     => 1,
					),
					'per_page' => array(
						'type'        => 'integer',
						'description' => 'The number of users per page.',
						'minimum'     => 1,
						'maximum'     => 100,
						'default'     => 20,
					),
				),
				'additionalProperties' => false,
				'default'              => array(),
			),
			'output_schema'       => array(
				'type'       => 'object',
				'properties' => array(
					'total' => array(
						'type'        => 'integer',
						'description' => 'The number of pending users on all pages.',
					),
					'users' => array(
						'type'        => 'array',
						'description' => 'The pending users on this page.',
						'items'       => array(
							'type'       => 'object',
							'properties' => array(
								'user_id'      => array(
									'type'        => 'integer',
									'description' => 'The ID to approve or unapprove the user with.',
								),
								'username'     => array(
									'type'        => 'string',
									'description' => 'The name the user logs in with.',
								),
								'display_name' => array(
									'type'        => 'string',
									'description' => 'The name shown for the user.',
								),
								'email'        => array(
									'type'        => 'string',
									'description' => 'The email address of the user.',
								),
								'registered'   => array(
									'type'        => 'string',
									'format'      => 'date-time',
									'description' => 'When the user registered, in UTC.',
								),
							),
							'required'   => array( 'user_id', 'username', 'display_name', 'email', 'registered' ),
						),
					),
				),
				'required'   => array( 'total', 'users' ),
			),
			'permission_callback' => 'wpau_ability_permission_callback',
			'execute_callback'    => 'wpau_ability_get_pending_users_callback',
			'meta'                => array(
				'show_in_rest' => true,
				'public'       => true,
				// MCP adapter versions before 0.6 ignore the general flag above.
				'mcp'          => array( 'public' => true ),
				'annotations'  => array(
					'readonly'    => true,
					'destructive' => false,
					'idempotent'  => true,
				),
			),
		)
	);

	$input_schema = array(
		'type'       => 'object',
		'properties' => array(
			'user_id' => array(
				'type'        => 'integer',
				'description' => 'The ID of the user to update.',
				'minimum'     => 1,
			),
		),
		'required'   => array( 'user_id' ),
	);

	$output_schema = array(
		'type'       => 'object',
		'properties' => array(
			'success' => array(
				'type'        => 'boolean',
				'description' => 'Whether the operation completed successfully.',
			),
			'user_id' => array(
				'type'        => 'integer',
				'description' => 'The ID of the user that was updated.',
			),
			'status'  => array(
				'type'        => 'string',
				'description' => 'The resulting approval status for the user.',
				'enum'        => array( 'approved', 'unapproved', 'pending' ),
			),
		),
		'required'   => array( 'success', 'user_id', 'status' ),
	);

	wp_register_ability(
		'wp-approve-user/approve',
		array(
			'label'               => 'Approve user',
			'description'         => 'Marks a user as approved so they can log in to the site.',
			'category'            => 'user-management',
			'input_schema'        => $input_schema,
			'output_schema'       => $output_schema,
			'permission_callback' => 'wpau_ability_permission_callback',
			'execute_callback'    => 'wpau_ability_approve_callback',
			'meta'                => array(
				'show_in_rest' => true,
				'public'       => true,
				// MCP adapter versions before 0.6 ignore the general flag above.
				'mcp'          => array( 'public' => true ),
			),
		)
	);

	wp_register_ability(
		'wp-approve-user/unapprove',
		array(
			'label'               => 'Unapprove user',
			'description'         => 'Marks a user as unapproved so they can no longer log in to the site.',
			'category'            => 'user-management',
			'input_schema'        => $input_schema,
			'output_schema'       => $output_schema,
			'permission_callback' => 'wpau_ability_permission_callback',
			'execute_callback'    => 'wpau_ability_unapprove_callback',
			'meta'                => array(
				'show_in_rest' => true,
				'public'       => true,
				// MCP adapter versions before 0.6 ignore the general flag above.
				'mcp'          => array( 'public' => true ),
			),
		)
	);
}
add_action( 'wp_abilities_api_init', 'wpau_register_abilities' );

/**
 * Permission callback shared by all abilities.
 *
 * @since 13
 *
 * @param array $input Input arguments validated against the input schema.
 * @return true|WP_Error True when the current user may promote users and edit the target user, if there is one. WP_Error otherwise.
 */
function wpau_ability_permission_callback( $input = array() ) {
	if ( ! current_user_can( 'promote_users' ) ) {
		return new WP_Error(
			'wpau_rest_forbidden',
			__( 'Sorry, you are not allowed to change user approval status.', 'wp-approve-user' ),
			array( 'status' => rest_authorization_required_code() )
		);
	}

	$user_id = isset( $input['user_id'] ) ? (int) $input['user_id'] : 0;

	if ( $user_id > 0 && ! current_user_can( 'edit_user', $user_id ) ) {
		return new WP_Error(
			'wpau_rest_forbidden',
			__( 'Sorry, you are not allowed to edit this user.', 'wp-approve-user' ),
			array( 'status' => rest_authorization_required_code() )
		);
	}

	return true;
}

/**
 * Execute callback for the ability to list pending users.
 *
 * @since 17
 *
 * @param array $input Input arguments validated against the input schema.
 * @return array Total number of pending users, and the users on the requested page.
 */
function wpau_ability_get_pending_users_callback( $input ) {
	$query = new WP_User_Query(
		array(
			// People who register on a network don't belong to a site until they're added to one.
			'blog_id'    => current_user_can( 'manage_network_users' ) ? 0 : get_current_blog_id(),
			'meta_key'   => 'wp-approve-user', // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_key
			'meta_value' => 'pending', // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_value
			'number'     => $input['per_page'] ?? 20,
			'paged'      => $input['page'] ?? 1,
			'orderby'    => array(
				'registered' => 'DESC',
				'ID'         => 'DESC',
			),
		)
	);

	$users = array();
	foreach ( $query->get_results() as $user ) {
		$users[] = array(
			'user_id'      => $user->ID,
			'username'     => $user->user_login,
			'display_name' => $user->display_name,
			'email'        => $user->user_email,
			'registered'   => mysql_to_rfc3339( $user->user_registered ) . 'Z',
		);
	}

	return array(
		'total' => $query->get_total(),
		'users' => $users,
	);
}

/**
 * Execute callback for the approve ability.
 *
 * Updates the three-state meta to `approved` and fires the `wpau_approve`
 * action so existing side-effects (approval email, logging, etc.) still run.
 *
 * @since 13
 *
 * @param array $input Input arguments validated against the input schema.
 * @return array|WP_Error Result payload or a WP_Error on failure.
 */
function wpau_ability_approve_callback( $input ) {
	$user_id = isset( $input['user_id'] ) ? (int) $input['user_id'] : 0;

	$userdata = $user_id > 0 ? get_userdata( $user_id ) : false;

	if ( ! $userdata ) {
		return new WP_Error(
			'wpau_invalid_user',
			__( 'The specified user does not exist.', 'wp-approve-user' ),
			array( 'status' => 404 )
		);
	}

	$admin_user = get_user_by( 'email', get_bloginfo( 'admin_email' ) );
	if ( $admin_user && (int) $admin_user->ID === $user_id ) {
		return new WP_Error(
			'wpau_cannot_edit_admin_email',
			__( 'The site admin email user cannot be modified through this ability.', 'wp-approve-user' ),
			array( 'status' => 403 )
		);
	}

	Obenland_Wp_Approve_User::mark_approved( $user_id );
	$status = Obenland_Wp_Approve_User::read_status_raw( $user_id );

	return array(
		'success' => 'approved' === $status,
		'user_id' => $user_id,
		'status'  => $status,
	);
}

/**
 * Execute callback for the unapprove ability.
 *
 * Updates the three-state meta to `unapproved` and fires the `wpau_unapprove`
 * action so existing side-effects (rejection email, logging, etc.) still run.
 *
 * @since 13
 *
 * @param array $input Input arguments validated against the input schema.
 * @return array|WP_Error Result payload or a WP_Error on failure.
 */
function wpau_ability_unapprove_callback( $input ) {
	$user_id = isset( $input['user_id'] ) ? (int) $input['user_id'] : 0;

	$userdata = $user_id > 0 ? get_userdata( $user_id ) : false;

	if ( ! $userdata ) {
		return new WP_Error(
			'wpau_invalid_user',
			__( 'The specified user does not exist.', 'wp-approve-user' ),
			array( 'status' => 404 )
		);
	}

	$admin_user = get_user_by( 'email', get_bloginfo( 'admin_email' ) );
	if ( $admin_user && (int) $admin_user->ID === $user_id ) {
		return new WP_Error(
			'wpau_cannot_edit_admin_email',
			__( 'The site admin email user cannot be modified through this ability.', 'wp-approve-user' ),
			array( 'status' => 403 )
		);
	}

	Obenland_Wp_Approve_User::mark_unapproved( $user_id );
	$status = Obenland_Wp_Approve_User::read_status_raw( $user_id );

	return array(
		'success' => 'unapproved' === $status,
		'user_id' => $user_id,
		'status'  => $status,
	);
}
