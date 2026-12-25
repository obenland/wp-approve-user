<?php
/**
 * Tests for Obenland_Wp_Approve_User.
 *
 * @package wp-approve-user
 */

/**
 * Covers the majority of Obenland_Wp_Approve_User.
 *
 * @coversDefaultClass Obenland_Wp_Approve_User
 */
class WPAU_Main_Class_Test extends WP_UnitTestCase {

	/**
	 * Admin user.
	 *
	 * @var WP_User
	 */
	public static $admin;

	/**
	 * Shared subscriber used in row-action / query tests.
	 *
	 * @var WP_User
	 */
	public static $subscriber;

	/**
	 * Arguments captured by filter_wp_mail_capture.
	 *
	 * @var array
	 */
	protected $captured_mail = array();

	/**
	 * Number of times filter_wp_mail_count was invoked.
	 *
	 * @var int
	 */
	protected $mail_filter_count = 0;

	/**
	 * Events captured by filter_schedule_event_capture.
	 *
	 * @var array
	 */
	protected $captured_events = array();

	/**
	 * Target user ID used by filter_map_meta_cap_deny_edit.
	 *
	 * @var int
	 */
	protected $deny_edit_target = 0;

	/**
	 * Sets up shared fixtures.
	 *
	 * @param WP_UnitTest_Factory $factory Factory.
	 */
	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ): void {
		self::$admin      = $factory->user->create_and_get( array( 'role' => 'administrator' ) );
		self::$subscriber = $factory->user->create_and_get( array( 'role' => 'subscriber' ) );

		if ( is_multisite() ) {
			grant_super_admin( self::$admin->ID );
		}
	}

	/**
	 * Resets per-test state.
	 */
	public function set_up() {
		parent::set_up();
		wp_set_current_user( self::$admin->ID );
		set_current_screen( 'users' );
		$_REQUEST                = array();
		$this->captured_mail     = array();
		$this->mail_filter_count = 0;
		$this->captured_events   = array();
		$this->deny_edit_target  = 0;
		add_filter( 'wp_mail_from', array( $this, 'filter_wp_mail_from' ) );
		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'pending' );
		delete_user_meta( self::$subscriber->ID, 'wp-approve-user-mail-sent' );
		delete_user_meta( self::$subscriber->ID, 'wp-approve-user-new-registration' );
	}

	/**
	 * Tears down per-test state.
	 *
	 * Hooks added with add_filter/add_action inside a test are automatically
	 * restored because WP_UnitTestCase snapshots and restores `$wp_filter`
	 * around every test, so explicit removal is not required here.
	 */
	public function tear_down() {
		$_REQUEST = array();
		parent::tear_down();
	}

	/**
	 * Builds a fresh instance and registers its hooks.
	 *
	 * @return Obenland_Wp_Approve_User
	 */
	protected function make_instance() {
		$instance = new Obenland_Wp_Approve_User();
		$instance->plugins_loaded();
		return $instance;
	}

	/**
	 * Hooks the throwing wp_redirect filter so tests can capture the
	 * intended redirect location without reaching the production exit().
	 */
	protected function capture_redirect() {
		add_filter( 'wp_redirect', array( $this, 'filter_wp_redirect_throw' ) );
	}

	/**
	 * Aborts execution via the `wp_redirect` filter.
	 *
	 * Throws so the caller can catch the intended redirect location without
	 * letting the production `exit()` kill the test runner.
	 *
	 * @param  string $location Target URL.
	 * @return void
	 *
	 * @throws WPAU_Redirect_Exception Always thrown; carries the location.
	 */
	public function filter_wp_redirect_throw( $location ) {
		throw new WPAU_Redirect_Exception( esc_url_raw( $location ) );
	}

	/**
	 * Captures the arguments passed to `wp_mail()`.
	 *
	 * @param  array $args Mailer arguments.
	 * @return array Unmodified `$args`.
	 */
	public function filter_wp_mail_capture( $args ) {
		$this->captured_mail = $args;
		return $args;
	}

	/**
	 * Counts invocations of `wp_mail()` without storing the arguments.
	 *
	 * @param  array $args Mailer arguments.
	 * @return array Unmodified `$args`.
	 */
	public function filter_wp_mail_count( $args ) {
		++$this->mail_filter_count;
		return $args;
	}

	/**
	 * Replaces the default sender, which is invalid on localhost and keeps core from sending.
	 *
	 * @return string
	 */
	public function filter_wp_mail_from(): string {
		return 'wordpress@example.test';
	}

	/**
	 * Enables the approval email in the default options via filter.
	 *
	 * @param  array $options Default options.
	 * @return array Options with `wpau-send-approve-email` set to true.
	 */
	public function filter_default_options_enable_approve_email( $options ) {
		$options['wpau-send-approve-email'] = true;
		return $options;
	}

	/**
	 * Returns a custom update message for the `wpau_update_message_handler` filter.
	 *
	 * @param  string $message Existing message.
	 * @param  string $update  Update key.
	 * @return string Custom message template.
	 */
	public function filter_update_message_handler_custom( $message, $update ) {
		return 'Custom for ' . $update . ' %d';
	}

	/**
	 * Overrides the `BLOG_TITLE` placeholder via the message placeholders filter.
	 *
	 * @param  array $placeholders Placeholder map.
	 * @return array Placeholders with BLOG_TITLE replaced.
	 */
	public function filter_message_placeholders_override( $placeholders ) {
		$placeholders['BLOG_TITLE'] = 'Filtered Title';
		return $placeholders;
	}

	/**
	 * Denies `edit_user` for a specific target via the `map_meta_cap` filter.
	 *
	 * @param  array  $caps    Primitive caps.
	 * @param  string $cap     Meta cap being mapped.
	 * @param  int    $user_id User attempting the action (unused).
	 * @param  array  $args    Cap arguments.
	 * @return array Mapped caps — `do_not_allow` for the denied target.
	 */
	public function filter_map_meta_cap_deny_edit( $caps, $cap, $user_id, $args ) {
		if ( 'edit_user' === $cap && isset( $args[0] ) && (int) $args[0] === $this->deny_edit_target ) {
			return array( 'do_not_allow' );
		}
		return $caps;
	}

	/**
	 * Captures scheduled cron events for the allow-list hook.
	 *
	 * @param  object $event Scheduled event.
	 * @return object Unmodified event.
	 */
	public function filter_schedule_event_capture( $event ) {
		if ( 'wpau_allowlist_users_cron' === $event->hook ) {
			$this->captured_events[] = $event;
		}
		return $event;
	}

	/**
	 * Smoke-checks that plugins_loaded() registers its hook surface.
	 *
	 * Picks a representative hook — the functional tests in this file
	 * already exercise each individual callback, so a single registration
	 * assertion is enough to catch a complete wiring regression.
	 *
	 * @covers ::plugins_loaded
	 */
	public function test_plugins_loaded_registers_admin_hooks() {
		$instance = new Obenland_Wp_Approve_User();
		$instance->plugins_loaded();

		$this->assertNotFalse(
			has_action( 'user_register', array( $instance, 'user_register' ) )
		);
	}

	/**
	 * The singleton accessor returns the same initialised instance on every call.
	 *
	 * Production code (wp-approve-user.php) calls ::get_instance() on plugins_loaded
	 * priority 0 and relies on every later caller reusing the same object so that
	 * pending/unapproved counts and registered hooks are not duplicated.
	 *
	 * @covers ::get_instance
	 */
	public function test_get_instance_returns_same_instance() {
		$previous                           = Obenland_Wp_Approve_User::$instance;
		Obenland_Wp_Approve_User::$instance = null;

		try {
			$first  = Obenland_Wp_Approve_User::get_instance();
			$second = Obenland_Wp_Approve_User::get_instance();

			$this->assertInstanceOf( Obenland_Wp_Approve_User::class, $first );
			$this->assertSame( $first, $second );
		} finally {
			/* Restore the original singleton so subsequent tests in the run reuse it. */
			Obenland_Wp_Approve_User::$instance = $previous;
		}
	}

	/**
	 * The constructor hydrates options.
	 *
	 * @covers ::__construct
	 * @covers ::get_options
	 */
	public function test_constructor_hydrates_options() {
		update_option(
			'wp-approve-user',
			array(
				'wpau-send-approve-email'   => true,
				'wpau-send-unapprove-email' => false,
				'wpau-approve-email'        => 'Hi USERNAME',
				'wpau-unapprove-email'      => '',
				'auto_approve_rules'        => array(),
			)
		);

		set_current_screen( 'dashboard' );
		$previous                           = Obenland_Wp_Approve_User::$instance;
		Obenland_Wp_Approve_User::$instance = null;

		try {
			$instance = new Obenland_Wp_Approve_User();

			$options = $instance->get_options();
			$this->assertTrue( $options['wpau-send-approve-email'] );
			$this->assertSame( 'Hi USERNAME', $options['wpau-approve-email'] );
		} finally {
			Obenland_Wp_Approve_User::$instance = $previous;
			delete_option( 'wp-approve-user' );
		}
	}

	/**
	 * Creates subscribers with the given approval status.
	 *
	 * @param string $status Approval status.
	 * @param int    $count  Number of users.
	 * @return int[] User IDs.
	 */
	protected function make_users( string $status, int $count ): array {
		$user_ids = self::factory()->user->create_many( $count, array( 'role' => 'subscriber' ) );
		foreach ( $user_ids as $user_id ) {
			update_user_meta( $user_id, 'wp-approve-user', $status );
		}
		return $user_ids;
	}

	/**
	 * Adds Pending and Unapproved sub-views with the current class on the active role.
	 *
	 * @covers ::views_users
	 * @covers ::count_users_by_status
	 * @covers ::get_screen_blog_id
	 * @covers ::get_role
	 */
	public function test_views_users_adds_links_when_counts_present() {
		$instance = new Obenland_Wp_Approve_User();

		// The shared subscriber is the third pending user.
		$this->make_users( 'pending', 2 );
		$this->make_users( 'unapproved', 2 );

		$_REQUEST['role'] = 'wpau_pending';
		$views            = $instance->views_users( array( 'all' => 'All' ) );
		$this->assertArrayHasKey( 'pending', $views );
		$this->assertArrayHasKey( 'unapproved', $views );
		$this->assertStringContainsString( 'class="current"', $views['pending'] );
		$this->assertStringContainsString( '(3)', $views['pending'] );
		$this->assertStringContainsString( '(2)', $views['unapproved'] );

		$_REQUEST['role'] = 'wpau_unapproved';
		$views            = $instance->views_users( array() );
		$this->assertStringContainsString( 'class="current"', $views['unapproved'] );
	}

	/**
	 * Site-users-network views point at site-users.php and only count that site's users.
	 *
	 * @covers ::views_users
	 * @covers ::count_users_by_status
	 * @covers ::get_screen_blog_id
	 */
	public function test_views_users_site_users_network_screen_uses_site_users_url() {
		if ( ! is_multisite() ) {
			$this->markTestSkipped( 'Multisite only.' );
		}

		set_current_screen( 'site-users-network' );
		$blog_id        = self::factory()->blog->create();
		$_REQUEST['id'] = $blog_id;

		// The shared subscriber is pending too, but not a member of the new site.
		list( $member_id ) = $this->make_users( 'pending', 1 );
		add_user_to_blog( $blog_id, $member_id, 'subscriber' );

		$instance = new Obenland_Wp_Approve_User();
		$views    = $instance->views_users( array() );
		$this->assertStringContainsString( 'site-users.php', $views['pending'] );
		$this->assertStringContainsString( 'id=' . $blog_id, $views['pending'] );
		$this->assertStringContainsString( '(1)', $views['pending'] );
	}

	/**
	 * Leaves the views array untouched when there are no pending or unapproved users.
	 *
	 * @covers ::views_users
	 */
	public function test_views_users_no_counts_returns_unchanged() {
		$instance = new Obenland_Wp_Approve_User();
		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'approved' );
		$views = $instance->views_users( array( 'all' => 'All' ) );
		$this->assertSame( array( 'all' => 'All' ), $views );
	}

	/**
	 * The Pending and Unapproved views list the matching users, even when other code queried users before.
	 *
	 * @covers ::users_list_table_query_args
	 * @dataProvider data_users_list_views
	 *
	 * @param string $role   Role in the request.
	 * @param string $status Approval status of the users expected in the list.
	 */
	public function test_users_list_is_limited_to_the_requested_status( string $role, string $status ) {
		$user_ids = array(
			'pending'    => $this->make_users( 'pending', 1 ),
			'unapproved' => $this->make_users( 'unapproved', 1 ),
		);

		$user_ids['pending'][] = self::$subscriber->ID;

		$_REQUEST['role'] = $role;
		$this->make_instance();
		get_users( array( 'number' => 1 ) );

		$list_table = _get_list_table( 'WP_Users_List_Table', array( 'screen' => 'users' ) );
		$list_table->prepare_items();

		$this->assertEqualSets( $user_ids[ $status ], wp_list_pluck( $list_table->items, 'ID' ) );
	}

	/**
	 * Data provider for test_users_list_is_limited_to_the_requested_status.
	 *
	 * @return array[]
	 */
	public function data_users_list_views(): array {
		return array(
			'pending'    => array( 'wpau_pending', 'pending' ),
			'unapproved' => array( 'wpau_unapproved', 'unapproved' ),
		);
	}

	/**
	 * Pending users get both the Approve and Unapprove row links.
	 *
	 * @covers ::user_row_actions
	 */
	public function test_user_row_actions_adds_both_links_for_pending() {
		$instance = new Obenland_Wp_Approve_User();
		$actions  = $instance->user_row_actions( array(), self::$subscriber );

		$this->assertArrayHasKey( 'wpau-approve', $actions );
		$this->assertArrayHasKey( 'wpau-unapprove', $actions );
		$this->assertStringContainsString( 'submitapprove', $actions['wpau-approve'] );
		$this->assertStringContainsString( 'action=wpau_approve', $actions['wpau-approve'] );
	}

	/**
	 * Approved users do not see the Approve row link.
	 *
	 * @covers ::user_row_actions
	 */
	public function test_user_row_actions_hides_approve_for_approved_user() {
		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'approved' );

		$instance = new Obenland_Wp_Approve_User();
		$actions  = $instance->user_row_actions( array(), self::$subscriber );

		$this->assertArrayNotHasKey( 'wpau-approve', $actions );
		$this->assertArrayHasKey( 'wpau-unapprove', $actions );
	}

	/**
	 * Unapproved users do not see the Unapprove row link.
	 *
	 * @covers ::user_row_actions
	 */
	public function test_user_row_actions_hides_unapprove_for_unapproved_user() {
		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'unapproved' );

		$instance = new Obenland_Wp_Approve_User();
		$actions  = $instance->user_row_actions( array(), self::$subscriber );

		$this->assertArrayHasKey( 'wpau-approve', $actions );
		$this->assertArrayNotHasKey( 'wpau-unapprove', $actions );
	}

	/**
	 * Does not add row actions to the current user's own row.
	 *
	 * @covers ::user_row_actions
	 */
	public function test_user_row_actions_skips_self() {
		$instance = new Obenland_Wp_Approve_User();
		$actions  = $instance->user_row_actions( array( 'x' => 'y' ), self::$admin );
		$this->assertSame( array( 'x' => 'y' ), $actions );
	}

	/**
	 * Site-users-network row actions carry the blog id through to site-users.php.
	 *
	 * @covers ::user_row_actions
	 */
	public function test_user_row_actions_site_users_network_uses_site_id() {
		if ( ! is_multisite() ) {
			$this->markTestSkipped( 'Multisite only.' );
		}

		set_current_screen( 'site-users-network' );
		$_REQUEST['id'] = 7;

		$instance = new Obenland_Wp_Approve_User();
		$actions  = $instance->user_row_actions( array(), self::$subscriber );
		$this->assertStringContainsString( 'site-users.php', $actions['wpau-approve'] );
	}

	/**
	 * The site admin email user is never gated regardless of approval state.
	 *
	 * @covers ::wp_authenticate_user
	 * @covers ::user_is_approved
	 */
	public function test_wp_authenticate_user_returns_admin_email_user() {
		$instance = new Obenland_Wp_Approve_User();

		$user = get_user_by( 'email', get_bloginfo( 'admin_email' ) );
		if ( ! $user ) {
			$this->markTestSkipped( 'No admin email user.' );
		}

		update_user_meta( $user->ID, 'wp-approve-user', 'unapproved' );
		$result = $instance->wp_authenticate_user( $user );
		$this->assertSame( $user, $result );
	}

	/**
	 * Approved users authenticate normally.
	 *
	 * @covers ::wp_authenticate_user
	 * @covers ::user_is_approved
	 */
	public function test_wp_authenticate_user_returns_approved_user() {
		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'approved' );
		$instance = new Obenland_Wp_Approve_User();
		$result   = $instance->wp_authenticate_user( self::$subscriber );
		$this->assertSame( self::$subscriber, $result );
	}

	/**
	 * Application Password authentication honours the approval state.
	 *
	 * The two filters mark the request as an API request and lift the SSL
	 * availability gate; the full core authentication path still runs.
	 *
	 * @covers ::wp_authenticate_application_password_errors
	 * @covers ::user_is_approved
	 * @dataProvider data_application_password_honours_approval_state
	 *
	 * @param string $status   Approval meta value.
	 * @param bool   $expected Whether authentication should succeed.
	 */
	public function test_application_password_honours_approval_state( $status, $expected ) {
		add_filter( 'application_password_is_api_request', '__return_true' );
		add_filter( 'wp_is_application_passwords_available', '__return_true' );

		$user = self::factory()->user->create_and_get( array( 'role' => 'editor' ) );
		update_user_meta( $user->ID, 'wp-approve-user', $status );

		$created = WP_Application_Passwords::create_new_application_password( $user->ID, array( 'name' => 'test' ) );
		$this->assertNotWPError( $created );

		$instance = new Obenland_Wp_Approve_User();
		$instance->plugins_loaded();

		$result = wp_authenticate_application_password( null, $user->user_login, $created[0] );

		if ( $expected ) {
			$this->assertInstanceOf( 'WP_User', $result );
			$this->assertSame( $user->ID, $result->ID );
		} else {
			$this->assertWPError( $result );
			$this->assertSame( 'wpau_confirmation_error', $result->get_error_code() );
		}
	}

	/**
	 * Data provider for test_application_password_honours_approval_state.
	 *
	 * @return array[]
	 */
	public function data_application_password_honours_approval_state() {
		return array(
			'approved'   => array( 'approved', true ),
			'unapproved' => array( 'unapproved', false ),
			'pending'    => array( 'pending', false ),
		);
	}

	/**
	 * Swaps wp_send_new_user_notifications for wp_new_user_notification on pending registrations so the pending user is not emailed.
	 *
	 * @covers ::register_new_user
	 */
	public function test_register_new_user_swaps_notification_when_pending() {
		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'pending' );
		add_action( 'register_new_user', 'wp_send_new_user_notifications' );

		$instance = new Obenland_Wp_Approve_User();
		$instance->register_new_user( self::$subscriber->ID );

		$this->assertFalse( has_action( 'register_new_user', 'wp_send_new_user_notifications' ) );
		$this->assertNotFalse( has_action( 'register_new_user', 'wp_new_user_notification' ) );
	}

	/**
	 * Leaves the register_new_user notification wiring untouched when the user is already approved.
	 *
	 * @covers ::register_new_user
	 */
	public function test_register_new_user_noop_when_not_pending() {
		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'approved' );

		$instance = new Obenland_Wp_Approve_User();
		$instance->register_new_user( self::$subscriber->ID );

		$this->assertFalse( has_action( 'register_new_user', 'wp_new_user_notification' ) );
	}

	/**
	 * Second-action dropdown values with a wpau_ prefix are dispatched as admin actions.
	 *
	 * @covers ::map_action2
	 */
	public function test_map_action2_dispatches_wpau_action() {
		$fired  = false;
		$record = static function () use ( &$fired ) {
			$fired = true;
		};
		add_action( 'admin_action_wpau_fake_action', $record );
		$_REQUEST['action2'] = 'wpau_fake_action';

		$instance = new Obenland_Wp_Approve_User();
		$instance->map_action2();

		remove_action( 'admin_action_wpau_fake_action', $record );

		$this->assertTrue( $fired );
	}

	/**
	 * Second-action values without a wpau_ prefix are left alone.
	 *
	 * @covers ::map_action2
	 */
	public function test_map_action2_ignores_other_actions() {
		$fired  = false;
		$record = static function () use ( &$fired ) {
			$fired = true;
		};
		add_action( 'admin_action_delete', $record );
		$_REQUEST['action2'] = 'delete';

		$instance = new Obenland_Wp_Approve_User();
		$instance->map_action2();

		remove_action( 'admin_action_delete', $record );

		$this->assertFalse( $fired );
	}

	/**
	 * `wpau_` must be a prefix, not a substring — values that merely contain it
	 * mid-string (e.g. an attacker-supplied `evil_wpau_x`) must not dispatch.
	 *
	 * @covers ::map_action2
	 */
	public function test_map_action2_rejects_substring_match() {
		$fired  = false;
		$record = static function () use ( &$fired ) {
			$fired = true;
		};
		add_action( 'admin_action_evil_wpau_action', $record );
		$_REQUEST['action2'] = 'evil_wpau_action';

		$instance = new Obenland_Wp_Approve_User();
		$instance->map_action2();

		remove_action( 'admin_action_evil_wpau_action', $record );

		$this->assertFalse( $fired );
	}

	/**
	 * Values that contain non-identifier characters after the prefix must not
	 * dispatch, even if the prefix itself is at position 0. Registering the
	 * tracker on the raw, sanitize_key-normalised, and prefix-only hook names
	 * catches dispatch under any of those forms — so a sanitiser that strips
	 * `<script>` and leaves a bare `wpau_` (which would pass the prefix gate)
	 * is also caught.
	 *
	 * @covers ::map_action2
	 */
	public function test_map_action2_rejects_non_identifier_suffix() {
		$fired_hooks = array();
		$record      = static function () use ( &$fired_hooks ) {
			$fired_hooks[] = current_filter();
		};
		add_action( 'admin_action_wpau_<script>', $record );
		add_action( 'admin_action_wpau_script', $record );
		add_action( 'admin_action_wpau_', $record );
		$_REQUEST['action2'] = 'wpau_<script>';

		$instance = new Obenland_Wp_Approve_User();
		$instance->map_action2();

		remove_action( 'admin_action_wpau_<script>', $record );
		remove_action( 'admin_action_wpau_script', $record );
		remove_action( 'admin_action_wpau_', $record );

		$this->assertSame( array(), $fired_hooks );
	}

	/**
	 * A crafted request like `?action2[]=foo` makes `$_REQUEST['action2']`
	 * an array. `sanitize_key()` calls `strtolower()` internally, which
	 * fatals with TypeError on PHP 8+ when handed a non-string. Guard
	 * against that and bail without dispatching.
	 *
	 * @covers ::map_action2
	 */
	public function test_map_action2_handles_array_input_without_fatal() {
		$_REQUEST['action2'] = array( 'wpau_foo' );

		$instance = new Obenland_Wp_Approve_User();
		$instance->map_action2();

		$this->assertTrue( true, 'map_action2() must return without a fatal when given array input.' );
	}

	/**
	 * Enqueues the plugin JS on the Users admin screen, versioned so browsers pick up updates.
	 *
	 * @covers ::admin_print_scripts_users_php
	 */
	public function test_admin_print_scripts_users_php_enqueues_script() {
		$instance = new Obenland_Wp_Approve_User();
		$instance->admin_print_scripts_users_php();
		$this->assertTrue( wp_script_is( 'wp-approve-user', 'enqueued' ) );

		$plugin = get_plugin_data( dirname( __DIR__ ) . '/wp-approve-user.php', false, false );
		$this->assertSame( $plugin['Version'], wp_scripts()->registered['wp-approve-user']->ver );
	}

	/**
	 * Rewrites the post-registration login message to explain that approval is pending.
	 *
	 * @covers ::wp_login_errors
	 */
	public function test_wp_login_errors_rewrites_registered_message() {
		$errors = new WP_Error();
		$errors->add( 'registered', 'Registration complete. Please check your email.' );

		$instance = new Obenland_Wp_Approve_User();
		$result   = $instance->wp_login_errors( $errors );
		$this->assertStringContainsString( 'once your registration is approved', $result->get_error_message( 'registered' ) );
	}

	/**
	 * Non-registered login errors are passed through untouched.
	 *
	 * @covers ::wp_login_errors
	 */
	public function test_wp_login_errors_passes_through_other_errors() {
		$errors = new WP_Error();
		$errors->add( 'other', 'whatever' );

		$instance = new Obenland_Wp_Approve_User();
		$result   = $instance->wp_login_errors( $errors );
		$this->assertSame( 'whatever', $result->get_error_message( 'other' ) );
	}

	/**
	 * Adds wpau_confirmation_error to the shake list so rejected logins shake the form.
	 *
	 * @covers ::shake_error_codes
	 */
	public function test_shake_error_codes_adds_our_code() {
		$instance = new Obenland_Wp_Approve_User();
		$codes    = $instance->shake_error_codes( array( 'foo' ) );
		$this->assertContains( 'wpau_confirmation_error', $codes );
	}

	/**
	 * Approving a new registration dispatches the approval email with placeholders replaced and records the mail-sent meta.
	 *
	 * @covers ::wpau_approve
	 * @covers ::populate_message
	 */
	public function test_wpau_approve_sends_email_when_enabled() {
		$user_id = self::factory()->user->create(
			array(
				'role'       => 'subscriber',
				'user_login' => 'alice.smith',
				'user_email' => 'alice@example.test',
			)
		);
		update_user_meta( $user_id, 'wp-approve-user', 'pending' );
		update_user_meta( $user_id, 'wp-approve-user-new-registration', true );

		update_option(
			'wp-approve-user',
			array(
				'wpau-send-approve-email'   => true,
				'wpau-approve-email'        => 'Hello USERNAME from BLOG_TITLE',
				'wpau-send-unapprove-email' => false,
				'wpau-unapprove-email'      => '',
			)
		);

		$instance = new Obenland_Wp_Approve_User();

		add_filter( 'wp_mail', array( $this, 'filter_wp_mail_capture' ) );
		add_filter( 'pre_wp_mail', '__return_true' );

		$instance->wpau_approve( $user_id );

		$this->assertNotEmpty( $this->captured_mail );
		$this->assertStringContainsString( 'Hello alice.smith from', $this->captured_mail['message'] );
		$this->assertEmpty( get_user_meta( $user_id, 'wp-approve-user-new-registration', true ) );
		$this->assertNotEmpty( get_user_meta( $user_id, 'wp-approve-user-mail-sent', true ) );
	}

	/**
	 * Approving a registration never emails two password links, since only the latest one works.
	 *
	 * @covers ::wpau_approve
	 * @dataProvider data_approval_emails
	 *
	 * @param bool     $send_email Whether the approval email is turned on.
	 * @param string   $message    Approval email.
	 * @param string[] $expected   Subjects of the emails the user gets.
	 */
	public function test_approval_emails( bool $send_email, string $message, array $expected ) {
		update_user_meta( self::$subscriber->ID, 'wp-approve-user-new-registration', true );
		update_option( 'blogname', 'Test' );
		update_option(
			'wp-approve-user',
			array(
				'wpau-send-approve-email' => $send_email,
				'wpau-approve-email'      => $message,
			)
		);
		reset_phpmailer_instance();

		( new Obenland_Wp_Approve_User() )->wpau_approve( self::$subscriber->ID );

		$this->assertSame( $expected, wp_list_pluck( tests_retrieve_phpmailer_instance()->mock_sent, 'subject' ) );
	}

	/**
	 * Data provider for test_approval_emails.
	 *
	 * @return array[]
	 */
	public function data_approval_emails(): array {
		return array(
			'approval email with a password link'    => array( true, 'Go to RESETLINK', array( '[Test] Registration approved' ) ),
			'approval email without a password link' => array( true, 'Hi', array( '[Test] Login Details', '[Test] Registration approved' ) ),
			'approval email turned off'              => array( false, 'Go to RESETLINK', array( '[Test] Login Details' ) ),
		);
	}

	/**
	 * Does not resend the approval email once the mail-sent meta is set.
	 *
	 * @covers ::wpau_approve
	 */
	public function test_wpau_approve_skips_when_already_sent() {
		update_user_meta( self::$subscriber->ID, 'wp-approve-user-mail-sent', true );

		update_option(
			'wp-approve-user',
			array(
				'wpau-send-approve-email'   => true,
				'wpau-approve-email'        => 'Hi',
				'wpau-send-unapprove-email' => false,
				'wpau-unapprove-email'      => '',
			)
		);

		add_filter( 'wp_mail', array( $this, 'filter_wp_mail_count' ) );
		add_filter( 'pre_wp_mail', '__return_true' );

		$instance = new Obenland_Wp_Approve_User();

		$instance->wpau_approve( self::$subscriber->ID );

		$this->assertSame( 0, $this->mail_filter_count );
	}

	/**
	 * Deleting an unapproved new registration dispatches the unapprove email with placeholders replaced.
	 *
	 * @covers ::delete_user
	 */
	public function test_delete_user_sends_unapprove_email() {
		$user_id = self::factory()->user->create(
			array(
				'role'          => 'subscriber',
				'user_login'    => 'alice',
				'user_nicename' => 'alice',
				'user_email'    => 'alice-unapprove@example.test',
			)
		);
		update_user_meta( $user_id, 'wp-approve-user', 'unapproved' );
		update_user_meta( $user_id, 'wp-approve-user-new-registration', true );

		update_option(
			'wp-approve-user',
			array(
				'wpau-send-approve-email'   => false,
				'wpau-approve-email'        => '',
				'wpau-send-unapprove-email' => true,
				'wpau-unapprove-email'      => 'Sorry USERNAME',
			)
		);

		add_filter( 'wp_mail', array( $this, 'filter_wp_mail_capture' ) );
		add_filter( 'pre_wp_mail', '__return_true' );

		$instance = new Obenland_Wp_Approve_User();

		$instance->delete_user( $user_id );

		$this->assertNotEmpty( $this->captured_mail );
		$this->assertStringContainsString( 'Sorry alice', $this->captured_mail['message'] );
	}

	/**
	 * Core's delete functions for single sites and networks both trigger the unapproval email.
	 *
	 * @covers ::plugins_loaded
	 * @covers ::delete_user
	 */
	public function test_deleting_a_user_sends_the_unapproval_email_once() {
		$user_id = self::factory()->user->create( array( 'user_email' => 'rejected@example.test' ) );
		update_user_meta( $user_id, 'wp-approve-user', 'unapproved' );
		update_user_meta( $user_id, 'wp-approve-user-new-registration', true );
		update_option(
			'wp-approve-user',
			array(
				'wpau-send-unapprove-email' => true,
				'wpau-unapprove-email'      => 'Sorry',
			)
		);
		$this->make_instance();
		reset_phpmailer_instance();

		if ( is_multisite() ) {
			wpmu_delete_user( $user_id );
		} else {
			wp_delete_user( $user_id );
		}

		$sent = tests_retrieve_phpmailer_instance()->mock_sent;
		$this->assertCount( 1, $sent );
		$this->assertSame( 'rejected@example.test', $sent[0]['to'][0][0] );
	}

	/**
	 * Deleting an unapproved user without the new-registration flag does not send any email.
	 *
	 * @covers ::delete_user
	 */
	public function test_delete_user_does_nothing_when_not_new_registration() {
		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'unapproved' );

		update_option(
			'wp-approve-user',
			array(
				'wpau-send-approve-email'   => false,
				'wpau-approve-email'        => '',
				'wpau-send-unapprove-email' => true,
				'wpau-unapprove-email'      => 'Sorry',
			)
		);

		add_filter( 'wp_mail', array( $this, 'filter_wp_mail_count' ) );
		add_filter( 'pre_wp_mail', '__return_true' );

		$instance = new Obenland_Wp_Approve_User();

		$instance->delete_user( self::$subscriber->ID );

		$this->assertSame( 0, $this->mail_filter_count );
	}

	/**
	 * Surfaces the "X users approved." admin notice for wpau-approved updates.
	 *
	 * @covers ::all_admin_notices
	 * @covers ::admin_action_wpau_update
	 */
	public function test_admin_action_wpau_update_adds_message_for_approved() {
		global $wp_settings_errors;
		$wp_settings_errors = array();

		$_REQUEST['update'] = 'wpau-approved';
		$_REQUEST['count']  = 2;
		$_GET['update']     = 'wpau-approved';

		$instance = new Obenland_Wp_Approve_User();
		$instance->admin_action_wpau_update();

		$settings_errors = get_settings_errors( 'wp-approve-user' );
		$this->assertNotEmpty( $settings_errors );
		$this->assertStringContainsString( '2', $settings_errors[0]['message'] );

		ob_start();
		$instance->all_admin_notices();
		$html = ob_get_clean();
		$this->assertStringContainsString( '2', $html );
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended, WordPress.Security.ValidatedSanitizedInput.InputNotValidated, WordPress.Security.ValidatedSanitizedInput.InputNotUnslashed, WordPress.Security.ValidatedSanitizedInput.InputNotSanitized, WordPress.Security.ValidatedSanitizedInput.MissingUnslash
		$this->assertSame( '-1', $_REQUEST['action'] );
		$this->assertArrayNotHasKey( 'update', $_GET ); // phpcs:ignore WordPress.Security.NonceVerification.Recommended
	}

	/**
	 * Surfaces the "X users unapproved." admin notice for wpau-unapproved updates.
	 *
	 * @covers ::admin_action_wpau_update
	 */
	public function test_admin_action_wpau_update_adds_message_for_unapproved() {
		global $wp_settings_errors;
		$wp_settings_errors = array();

		$_REQUEST['update'] = 'wpau-unapproved';
		$_REQUEST['count']  = 1;

		$instance = new Obenland_Wp_Approve_User();
		$instance->admin_action_wpau_update();

		$settings_errors = get_settings_errors( 'wp-approve-user' );
		$this->assertNotEmpty( $settings_errors );
	}

	/**
	 * Routes unknown update keys through the wpau_update_message_handler filter.
	 *
	 * @covers ::admin_action_wpau_update
	 */
	public function test_admin_action_wpau_update_uses_custom_filter() {
		global $wp_settings_errors;
		$wp_settings_errors = array();

		$_REQUEST['update'] = 'wpau-custom';
		$_REQUEST['count']  = 5;

		add_filter(
			'wpau_update_message_handler',
			array( $this, 'filter_update_message_handler_custom' ),
			10,
			2
		);

		$instance = new Obenland_Wp_Approve_User();
		$instance->admin_action_wpau_update();

		$settings_errors = get_settings_errors( 'wp-approve-user' );
		$this->assertStringContainsString( 'Custom for wpau-custom 5', $settings_errors[0]['message'] );
	}

	/**
	 * Returns early when no update query arg is present.
	 *
	 * @covers ::admin_action_wpau_update
	 */
	public function test_admin_action_wpau_update_returns_without_update() {
		$instance = new Obenland_Wp_Approve_User();
		$this->assertNull( $instance->admin_action_wpau_update() );
	}

	/**
	 * Sanitises the `update` query arg with `sanitize_key()` before passing it
	 * to the `wpau_update_message_handler` filter, so naive third-party
	 * consumers cannot reflect attacker-controlled markup back into the admin.
	 *
	 * @covers ::admin_action_wpau_update
	 */
	public function test_admin_action_wpau_update_sanitizes_update_arg_passed_to_filter() {
		global $wp_settings_errors;
		$wp_settings_errors = array();

		$_REQUEST['update'] = '<script>alert(1)</script>';
		$_REQUEST['count']  = 0;

		$captured = null;
		$callback = static function ( $message, $update ) use ( &$captured ) {
			$captured = $update;
			return 'noop %d';
		};
		add_filter( 'wpau_update_message_handler', $callback, 10, 2 );

		$instance = new Obenland_Wp_Approve_User();
		$instance->admin_action_wpau_update();

		remove_filter( 'wpau_update_message_handler', $callback, 10 );

		$this->assertNotNull( $captured, 'Filter should have been called for an unknown update key.' );
		$this->assertStringNotContainsString( '<', (string) $captured );
		$this->assertStringNotContainsString( '>', (string) $captured );
		$this->assertStringNotContainsString( '(', (string) $captured );
		$this->assertStringNotContainsString( ')', (string) $captured );
	}

	/**
	 * Bails when the sanitised update key collapses to an empty string —
	 * a raw value of pure punctuation must not reach the filter or
	 * register an empty-coded settings error.
	 *
	 * @covers ::admin_action_wpau_update
	 */
	public function test_admin_action_wpau_update_bails_when_sanitized_empty() {
		global $wp_settings_errors;
		$wp_settings_errors = array();

		$_REQUEST['update'] = '!!!';
		$_REQUEST['count']  = 0;

		$called   = false;
		$callback = static function ( $message ) use ( &$called ) {
			$called = true;
			return $message;
		};
		add_filter( 'wpau_update_message_handler', $callback );

		$instance = new Obenland_Wp_Approve_User();
		$instance->admin_action_wpau_update();

		remove_filter( 'wpau_update_message_handler', $callback );

		$this->assertFalse( $called, 'Filter must not run when the sanitised update key is empty.' );
		$this->assertEmpty( get_settings_errors( 'wp-approve-user' ) );
	}

	/**
	 * A crafted request like `?update[]=x` makes `$_REQUEST['update']` an
	 * array, which would fatal inside `sanitize_key()` on PHP 8+. The
	 * handler must coerce or bail safely so a malformed request can't crash
	 * the admin notice path.
	 *
	 * @covers ::admin_action_wpau_update
	 */
	public function test_admin_action_wpau_update_handles_array_input_without_fatal() {
		global $wp_settings_errors;
		$wp_settings_errors = array();

		$_REQUEST['update'] = array( 'wpau-approved' );
		$_REQUEST['count']  = 0;

		$instance = new Obenland_Wp_Approve_User();
		$instance->admin_action_wpau_update();

		$this->assertEmpty(
			get_settings_errors( 'wp-approve-user' ),
			'Array input must not register a settings error.'
		);
	}

	/**
	 * The row-action approve writes approved meta and redirects with update=wpau-approved.
	 *
	 * @covers ::admin_action_wpau_approve
	 * @covers ::approve
	 * @covers ::check_user
	 * @covers ::has_remaining_users
	 */
	public function test_admin_action_wpau_approve_redirects_and_approves() {
		$instance = $this->make_instance();

		$_REQUEST['user']     = self::$subscriber->ID;
		$_REQUEST['role']     = 'wpau_pending';
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'wpau-approve-users' );

		$this->capture_redirect();

		try {
			$instance->admin_action_wpau_approve();
			$this->fail( 'Expected redirect.' );
		} catch ( WPAU_Redirect_Exception $e ) {
			$this->assertStringContainsString( 'update=wpau-approved', $e->location );
			// That was the last pending user, so there is no Pending view to return to.
			$this->assertStringNotContainsString( 'role=', $e->location );
		}

		$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( self::$subscriber->ID ) );
	}

	/**
	 * Approving works when the site admin email doesn't belong to a user.
	 *
	 * @covers ::check_user
	 * @covers ::has_remaining_users
	 */
	public function test_approve_without_a_user_for_the_admin_email() {
		$admin_email = static function () {
			return 'nobody@example.test';
		};
		add_filter( 'pre_option_admin_email', $admin_email );

		$instance             = $this->make_instance();
		$_REQUEST['user']     = self::$subscriber->ID;
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'wpau-approve-users' );

		$this->capture_redirect();

		try {
			$instance->admin_action_wpau_approve();
			$this->fail( 'Expected redirect.' );
		} catch ( WPAU_Redirect_Exception $e ) {
			$this->assertStringContainsString( 'update=wpau-approved', $e->location );
		} finally {
			remove_filter( 'pre_option_admin_email', $admin_email );
		}

		$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( self::$subscriber->ID ) );
	}

	/**
	 * Approve with no user query arg redirects back to users.php without touching any meta.
	 *
	 * @covers ::admin_action_wpau_approve
	 * @covers ::check_user
	 */
	public function test_admin_action_wpau_approve_empty_user_redirects() {
		$instance = $this->make_instance();

		$_REQUEST['_wpnonce'] = wp_create_nonce( 'wpau-approve-users' );

		$this->capture_redirect();

		try {
			$instance->admin_action_wpau_approve();
			$this->fail( 'Expected redirect.' );
		} catch ( WPAU_Redirect_Exception $e ) {
			$this->assertStringEndsWith( '/users.php', $e->location );
		}
	}

	/**
	 * The row-action unapprove writes unapproved meta and redirects with update=wpau-unapproved.
	 *
	 * @covers ::admin_action_wpau_unapprove
	 * @covers ::unapprove
	 */
	public function test_admin_action_wpau_unapprove_redirects_and_unapproves() {
		$instance = $this->make_instance();

		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'approved' );

		$_REQUEST['user']     = self::$subscriber->ID;
		$_REQUEST['role']     = 'wpau_unapproved';
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'wpau-unapprove-users' );

		$this->capture_redirect();

		try {
			$instance->admin_action_wpau_unapprove();
			$this->fail( 'Expected redirect.' );
		} catch ( WPAU_Redirect_Exception $e ) {
			$this->assertStringContainsString( 'update=wpau-unapproved', $e->location );
		}

		$this->assertSame( 'unapproved', Obenland_Wp_Approve_User::read_status_raw( self::$subscriber->ID ) );
	}

	/**
	 * Bulk approve dispatched via do_action approves the selected users and redirects.
	 *
	 * @covers ::admin_action_wpau_bulk_approve
	 * @covers ::set_up_role_context
	 */
	public function test_admin_action_wpau_bulk_approve_redirects() {
		$this->make_instance();

		$_REQUEST['users']            = array( self::$subscriber->ID );
		$_REQUEST['_wp_http_referer'] = '/wp-admin/users.php?role=wpau_pending';
		$_REQUEST['_wpnonce']         = wp_create_nonce( 'bulk-users' );

		$this->capture_redirect();

		try {
			do_action( 'admin_action_wpau_bulk_approve' );
			$this->fail( 'Expected redirect.' );
		} catch ( WPAU_Redirect_Exception $e ) {
			$this->assertStringContainsString( 'update=wpau-approved', $e->location );
		}

		$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( self::$subscriber->ID ) );
	}

	/**
	 * On the network users screen the bulk approve flow must verify the
	 * `bulk-users-network` nonce (not the site-scoped `bulk-users` nonce)
	 * and still apply the approved meta to the selected users.
	 *
	 * @covers ::admin_action_wpau_bulk_approve
	 * @covers ::check_user
	 */
	public function test_admin_action_wpau_bulk_approve_on_users_network_screen() {
		if ( ! is_multisite() ) {
			$this->markTestSkipped( 'Multisite only.' );
		}

		$this->make_instance();

		$previous_screen = get_current_screen();
		set_current_screen( 'users-network' );

		/*
		 * On the network users screen the bulk form submits user IDs under
		 * the `allusers` key (site-users.php) rather than `users` — matches
		 * the key check_user() reads when current_action() is wpau_bulk_*.
		 */
		$_REQUEST['allusers'] = array( self::$subscriber->ID );
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'bulk-users-network' );

		$this->capture_redirect();

		try {
			do_action( 'admin_action_wpau_bulk_approve' );
			$this->fail( 'Expected redirect.' );
		} catch ( WPAU_Redirect_Exception $e ) {
			$this->assertStringContainsString( 'update=wpau-approved', $e->location );
		} finally {
			if ( $previous_screen ) {
				set_current_screen( $previous_screen );
			}
		}

		$this->assertSame(
			'approved',
			Obenland_Wp_Approve_User::read_status_raw( self::$subscriber->ID )
		);
	}

	/**
	 * Bulk unapprove from the unapproved view redirects back to the unapproved list.
	 *
	 * @covers ::admin_action_wpau_bulk_unapprove
	 */
	public function test_admin_action_wpau_bulk_unapprove_redirects() {
		$this->make_instance();

		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'approved' );

		$_REQUEST['users']    = array( self::$subscriber->ID );
		$_REQUEST['role']     = 'wpau_unapproved';
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'bulk-users' );

		$this->capture_redirect();

		try {
			do_action( 'admin_action_wpau_bulk_unapprove' );
			$this->fail( 'Expected redirect.' );
		} catch ( WPAU_Redirect_Exception $e ) {
			$this->assertStringContainsString( 'role=wpau_unapproved', $e->location );
		}
	}

	/**
	 * Approve keeps the role=wpau_pending query arg while pending users remain.
	 *
	 * @covers ::approve
	 * @covers ::has_remaining_users
	 */
	public function test_approve_sets_role_when_has_remaining_pending() {
		$instance = $this->make_instance();

		$this->make_users( 'pending', 1 );

		$_REQUEST['user']     = self::$subscriber->ID;
		$_REQUEST['role']     = 'wpau_pending';
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'wpau-approve-users' );

		$this->capture_redirect();

		try {
			$instance->admin_action_wpau_approve();
			$this->fail( 'Expected redirect.' );
		} catch ( WPAU_Redirect_Exception $e ) {
			$this->assertStringContainsString( 'role=wpau_pending', $e->location );
		}
	}

	/**
	 * Unapprove keeps the role=wpau_unapproved query arg, since the list has at least the user it just added.
	 *
	 * @covers ::unapprove
	 * @covers ::has_remaining_users
	 */
	public function test_unapprove_sets_role_when_has_remaining_unapproved() {
		$instance = $this->make_instance();

		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'approved' );

		$_REQUEST['user']     = self::$subscriber->ID;
		$_REQUEST['role']     = 'wpau_unapproved';
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'wpau-unapprove-users' );

		$this->capture_redirect();

		try {
			$instance->admin_action_wpau_unapprove();
			$this->fail( 'Expected redirect.' );
		} catch ( WPAU_Redirect_Exception $e ) {
			$this->assertStringContainsString( 'role=wpau_unapproved', $e->location );
		}
	}

	/**
	 * Approve dies with a capability error when the current user cannot edit the target.
	 *
	 * @covers ::approve
	 */
	public function test_approve_wp_dies_when_user_cant_edit_target() {
		$this->deny_edit_target = self::$subscriber->ID;
		$instance               = $this->make_instance();

		$_REQUEST['user']     = self::$subscriber->ID;
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'wpau-approve-users' );

		add_filter( 'map_meta_cap', array( $this, 'filter_map_meta_cap_deny_edit' ), 10, 4 );

		$this->expectException( WPDieException::class );
		$instance->admin_action_wpau_approve();
	}

	/**
	 * Unapprove dies with a capability error when the current user cannot edit the target.
	 *
	 * @covers ::unapprove
	 */
	public function test_unapprove_wp_dies_when_user_cant_edit_target() {
		$this->deny_edit_target = self::$subscriber->ID;
		update_user_meta( self::$subscriber->ID, 'wp-approve-user', 'approved' );

		$instance = $this->make_instance();

		$_REQUEST['user']     = self::$subscriber->ID;
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'wpau-unapprove-users' );

		add_filter( 'map_meta_cap', array( $this, 'filter_map_meta_cap_deny_edit' ), 10, 4 );

		$this->expectException( WPDieException::class );
		$instance->admin_action_wpau_unapprove();
	}

	/**
	 * Bulk actions cause check_user() to read the users[] request key instead of user.
	 *
	 * @covers ::check_user
	 */
	public function test_check_user_bulk_action_uses_users_key() {
		global $wp_current_filter;

		$instance = new Obenland_Wp_Approve_User();
		$reflect  = new ReflectionObject( $instance );
		$method   = $reflect->getMethod( 'check_user' );
		$method->setAccessible( true );

		$_REQUEST['users'] = array( self::$subscriber->ID );

		$wp_current_filter[] = 'admin_action_wpau_bulk_approve';
		try {
			list( $user_ids ) = $method->invoke( $instance );
		} finally {
			array_pop( $wp_current_filter );
		}

		$this->assertSame( array( self::$subscriber->ID ), $user_ids );
	}

	/**
	 * Dies with a capability error when the current user lacks promote_users.
	 *
	 * @covers ::check_user
	 */
	public function test_check_user_wp_dies_without_promote_users_cap() {
		$instance = $this->make_instance();

		wp_set_current_user( self::$subscriber->ID );
		$_REQUEST['user']     = self::$subscriber->ID;
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'wpau-approve-users' );

		$this->expectException( WPDieException::class );
		$instance->admin_action_wpau_approve();
	}

	/**
	 * Other roles are left untouched.
	 *
	 * @covers ::users_list_table_query_args
	 */
	public function test_users_list_table_query_args_ignores_other_roles() {
		$_REQUEST['role'] = 'administrator';
		$args             = array( 'role' => 'administrator' );

		$this->assertSame( $args, $this->make_instance()->users_list_table_query_args( $args ) );
	}

	/**
	 * The wpau_message_placeholders filter can override the BLOG_TITLE placeholder before replacement.
	 *
	 * @covers ::populate_message
	 */
	public function test_populate_message_filter_is_applied() {
		$instance = new Obenland_Wp_Approve_User();
		$reflect  = new ReflectionObject( $instance );
		$method   = $reflect->getMethod( 'populate_message' );
		$method->setAccessible( true );

		add_filter( 'wpau_message_placeholders', array( $this, 'filter_message_placeholders_override' ) );

		$result = $method->invoke( $instance, 'Welcome to BLOG_TITLE', self::$subscriber );
		$this->assertSame( 'Welcome to Filtered Title', $result );
	}

	/**
	 * RESETLINK is replaced with a wp-login.php password-reset URL that includes the user login.
	 *
	 * @covers ::populate_message
	 */
	public function test_populate_message_replaces_resetlink() {
		$user = self::factory()->user->create_and_get(
			array(
				'user_login' => 'foo@bar',
				'user_email' => 'foo-bar@example.org',
				'role'       => 'subscriber',
			)
		);

		$instance = new Obenland_Wp_Approve_User();
		$reflect  = new ReflectionObject( $instance );
		$method   = $reflect->getMethod( 'populate_message' );
		$method->setAccessible( true );

		$result = $method->invoke( $instance, 'Reset: RESETLINK', $user );

		$encoded_login = 'login=' . rawurlencode( $user->user_login );

		$this->assertStringStartsWith( 'Reset: ', $result );
		$this->assertStringContainsString( 'wp-login.php', $result );
		$this->assertStringContainsString( 'action=rp', $result );
		$this->assertStringContainsString( 'key=', $result );
		$this->assertStringContainsString( $encoded_login, $result );
		$this->assertSame( 1, substr_count( $result, $encoded_login ) );
		$this->assertStringNotContainsString( 'login=' . rawurlencode( rawurlencode( $user->user_login ) ), $result );
		$this->assertStringNotContainsString( 'RESETLINK', $result );
	}

	/**
	 * Messages without RESETLINK do not generate a password-reset key (no user_activation_key side effect).
	 *
	 * @covers ::populate_message
	 */
	public function test_populate_message_without_resetlink_skips_key_generation() {
		$user_id = self::factory()->user->create( array( 'role' => 'subscriber' ) );
		$user    = get_userdata( $user_id );

		$this->assertEmpty( $user->user_activation_key );

		$instance = new Obenland_Wp_Approve_User();
		$reflect  = new ReflectionObject( $instance );
		$method   = $reflect->getMethod( 'populate_message' );
		$method->setAccessible( true );

		$result = $method->invoke( $instance, 'Hello USERNAME', $user );

		$this->assertStringNotContainsString( 'action=rp', $result );
		$this->assertStringNotContainsString( 'key=', $result );

		$refreshed = get_userdata( $user_id );
		$this->assertEmpty( $refreshed->user_activation_key );
	}

	/**
	 * Falls back to the login URL when get_password_reset_key() returns a WP_Error.
	 *
	 * @covers ::populate_message
	 */
	public function test_populate_message_resetlink_falls_back_on_wp_error() {
		add_filter( 'allow_password_reset', '__return_false' );

		$instance = new Obenland_Wp_Approve_User();
		$reflect  = new ReflectionObject( $instance );
		$method   = $reflect->getMethod( 'populate_message' );
		$method->setAccessible( true );

		$result = $method->invoke( $instance, 'Reset: RESETLINK', self::$subscriber );

		remove_filter( 'allow_password_reset', '__return_false' );

		$this->assertStringContainsString( wp_login_url(), $result );
		$this->assertStringNotContainsString( 'action=rp', $result );
		$this->assertStringNotContainsString( 'RESETLINK', $result );
	}

	/**
	 * Deprecated update_option_users_can_register() emits a _deprecated_function notice.
	 *
	 * @covers ::update_option_users_can_register
	 */
	public function test_deprecated_update_option_users_can_register() {
		$instance = new Obenland_Wp_Approve_User();
		$this->setExpectedDeprecated( 'update_option_users_can_register' );
		$instance->update_option_users_can_register( 0, 1 );
	}

	/**
	 * Deprecated activation() emits a notice and forwards to wp_approve_user_activate().
	 *
	 * @covers ::activation
	 */
	public function test_deprecated_activation() {
		$instance = new Obenland_Wp_Approve_User();
		$this->setExpectedDeprecated( 'activation' );
		$instance->activation();
	}
}
