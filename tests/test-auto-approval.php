<?php
/**
 * Tests for the rule-based auto-approval feature.
 *
 * @package wp-approve-user
 */

/**
 * Covers auto_approve_user, sanitize_auto_approve_rules, and the
 * wpau_auto_approve_rules filter surface.
 *
 * @coversDefaultClass Obenland_Wp_Approve_User
 */
class WPAU_Auto_Approval_Test extends WP_UnitTestCase {

	/**
	 * Admin user.
	 *
	 * @var WP_User
	 */
	public static $admin;

	/**
	 * Sets up shared fixtures.
	 *
	 * @param WP_UnitTest_Factory $factory Factory.
	 */
	public static function wpSetUpBeforeClass( WP_UnitTest_Factory $factory ): void {
		self::$admin = $factory->user->create_and_get( array( 'role' => 'administrator' ) );

		if ( is_multisite() ) {
			grant_super_admin( self::$admin->ID );
		}
	}

	/**
	 * Resets the plugin option and the logged-in user before each test.
	 */
	public function set_up() {
		parent::set_up();
		delete_option( 'wp-approve-user' );
		wp_set_current_user( 0 );
		add_filter( 'pre_option_users_can_register', '__return_true' );
	}

	/**
	 * Cleans up the plugin option after each test.
	 */
	public function tear_down() {
		$_SERVER['REMOTE_ADDR'] = '127.0.0.1';
		delete_option( 'wp-approve-user' );
		parent::tear_down();
	}

	/**
	 * Builds a subscriber user for auto-approval tests.
	 *
	 * @param string $email Email address to assign.
	 * @return WP_User
	 */
	protected function make_subscriber( $email ) {
		return self::factory()->user->create_and_get(
			array(
				'role'       => 'subscriber',
				'user_email' => $email,
			)
		);
	}

	/**
	 * Writes a pre-sanitized rules array straight to the option so the
	 * constructor picks it up.
	 *
	 * @param array $rules List of rule arrays to store.
	 */
	protected function store_rules( $rules ) {
		update_option(
			'wp-approve-user',
			array(
				'wpau-send-approve-email'   => false,
				'wpau-send-unapprove-email' => false,
				'wpau-approve-email'        => '',
				'wpau-unapprove-email'      => '',
				'auto_approve_rules'        => $rules,
			)
		);
	}

	/**
	 * Flips the meta to 'approved' and fires wpau_approve when the email
	 * domain rule matches.
	 *
	 * @covers ::auto_approve_user
	 * @covers ::auto_approve_rule_matches
	 */
	public function test_matching_email_domain_rule_approves_and_fires_action() {
		$this->store_rules(
			array(
				array(
					'type'  => 'email_domain',
					'value' => 'example.test',
				),
			)
		);

		$user = $this->make_subscriber( 'new-hire@example.test' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		$fired    = array();
		$listener = static function ( $id ) use ( &$fired ) {
			$fired[] = $id;
		};
		add_action( 'wpau_approve', $listener );

		try {
			$instance = new Obenland_Wp_Approve_User();
			$instance->auto_approve_user( $user->ID );

			$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
			$this->assertSame( array( $user->ID ), $fired );
		} finally {
			remove_action( 'wpau_approve', $listener );
		}
	}

	/**
	 * Email domain comparison is case-insensitive and ignores sub-addresses.
	 *
	 * @covers ::auto_approve_rule_matches
	 */
	public function test_email_domain_match_is_case_insensitive() {
		$this->store_rules(
			array(
				array(
					'type'  => 'email_domain',
					'value' => 'example.test',
				),
			)
		);

		$user = $this->make_subscriber( 'someone@EXAMPLE.TEST' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		$instance = new Obenland_Wp_Approve_User();
		$instance->auto_approve_user( $user->ID );

		$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
	}

	/**
	 * Non-matching domains leave the user pending.
	 *
	 * @covers ::auto_approve_user
	 */
	public function test_non_matching_rule_leaves_user_pending() {
		$this->store_rules(
			array(
				array(
					'type'  => 'email_domain',
					'value' => 'mycompany.com',
				),
			)
		);

		$user = $this->make_subscriber( 'stranger@example.test' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		$instance = new Obenland_Wp_Approve_User();
		$instance->auto_approve_user( $user->ID );

		$this->assertSame( 'pending', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
	}

	/**
	 * Rules added via the wpau_auto_approve_rules filter are honoured.
	 *
	 * @covers ::auto_approve_user
	 */
	public function test_filter_added_rule_is_evaluated() {
		// Nothing stored in the option — filter is the only source.
		$this->store_rules( array() );

		$user = $this->make_subscriber( 'dev@filter.test' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		$filter = static function () {
			return array(
				array(
					'type'  => 'email_domain',
					'value' => 'filter.test',
				),
			);
		};
		add_filter( 'wpau_auto_approve_rules', $filter );

		try {
			$instance = new Obenland_Wp_Approve_User();
			$instance->auto_approve_user( $user->ID );

			$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
		} finally {
			remove_filter( 'wpau_auto_approve_rules', $filter );
		}
	}

	/**
	 * When multiple rules match the first one wins and later rules are not
	 * evaluated (proved indirectly by asserting wpau_approve only fires once).
	 *
	 * @covers ::auto_approve_user
	 */
	public function test_first_matching_rule_wins() {
		$this->store_rules(
			array(
				array(
					'type'  => 'email_domain',
					'value' => 'example.test',
				),
				array(
					'type'  => 'email_domain',
					'value' => 'example.test',
				),
			)
		);

		$user = $this->make_subscriber( 'first-match@example.test' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		$count    = 0;
		$listener = static function () use ( &$count ) {
			++$count;
		};
		add_action( 'wpau_approve', $listener );

		try {
			$instance = new Obenland_Wp_Approve_User();
			$instance->auto_approve_user( $user->ID );

			$this->assertSame( 1, $count );
			$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
		} finally {
			remove_action( 'wpau_approve', $listener );
		}
	}

	/**
	 * An empty (or missing) rules list is a safe no-op.
	 *
	 * @covers ::auto_approve_user
	 */
	public function test_empty_rules_list_is_noop() {
		$this->store_rules( array() );

		$user = $this->make_subscriber( 'nobody@example.test' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		$instance = new Obenland_Wp_Approve_User();
		$instance->auto_approve_user( $user->ID );

		$this->assertSame( 'pending', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
	}

	/**
	 * Admin-created users already carry 'approved' meta when auto_approve_user
	 * runs — the handler must not re-fire wpau_approve for them (which would
	 * double-send the welcome email).
	 *
	 * @covers ::auto_approve_user
	 */
	public function test_admin_created_user_is_skipped() {
		$this->store_rules(
			array(
				array(
					'type'  => 'email_domain',
					'value' => 'example.test',
				),
			)
		);

		$user = $this->make_subscriber( 'admin-hire@example.test' );

		/*
		 * Simulate the user_register() path for an admin-created user: meta is
		 * already 'approved', so auto_approve_user should bail out early.
		 */
		update_user_meta( $user->ID, 'wp-approve-user', 'approved' );

		$fired    = 0;
		$listener = static function () use ( &$fired ) {
			++$fired;
		};
		add_action( 'wpau_approve', $listener );

		try {
			$instance = new Obenland_Wp_Approve_User();
			$instance->auto_approve_user( $user->ID );

			$this->assertSame( 0, $fired );
			$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
		} finally {
			remove_action( 'wpau_approve', $listener );
		}
	}

	/**
	 * Malformed rule entries (non-array, missing keys) are ignored without
	 * throwing and without approving.
	 *
	 * @covers ::auto_approve_user
	 */
	public function test_malformed_rule_entries_are_ignored() {
		$this->store_rules(
			array(
				'not-an-array',
				array( 'type' => 'email_domain' ),
				array( 'value' => 'example.test' ),
				array(
					'type'  => 'unknown_type',
					'value' => 'example.test',
				),
			)
		);

		$user = $this->make_subscriber( 'still-pending@example.test' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		$instance = new Obenland_Wp_Approve_User();
		$instance->auto_approve_user( $user->ID );

		$this->assertSame( 'pending', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
	}

	/**
	 * The wpau_auto_approve_rules filter receives the user ID so developers
	 * can customise per-user.
	 *
	 * @covers ::auto_approve_user
	 */
	public function test_filter_receives_user_id() {
		$this->store_rules( array() );

		$user = $this->make_subscriber( 'per-user@example.test' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		$captured = null;
		$filter   = static function ( $rules, $user_id ) use ( &$captured ) {
			$captured = $user_id;
			return $rules;
		};
		add_filter( 'wpau_auto_approve_rules', $filter, 10, 2 );

		try {
			$instance = new Obenland_Wp_Approve_User();
			$instance->auto_approve_user( $user->ID );

			$this->assertSame( $user->ID, $captured );
		} finally {
			remove_filter( 'wpau_auto_approve_rules', $filter, 10 );
		}
	}

	/**
	 * Default options include an empty auto_approve_rules array so the
	 * plugin option has a stable shape on new installs.
	 *
	 * @covers ::default_options
	 */
	public function test_default_options_include_auto_approve_rules_key() {
		$instance = new Obenland_Wp_Approve_User();
		$method   = new ReflectionMethod( $instance, 'default_options' );
		$method->setAccessible( true );
		$defaults = $method->invoke( $instance );

		$this->assertArrayHasKey( 'auto_approve_rules', $defaults );
		$this->assertSame( array(), $defaults['auto_approve_rules'] );
	}

	/**
	 * A ghost user id (pending meta but no user row) bails without firing approve.
	 *
	 * @covers ::auto_approve_user
	 */
	public function test_auto_approve_user_bails_on_missing_user() {
		$this->store_rules(
			array(
				array(
					'type'  => 'email_domain',
					'value' => 'example.test',
				),
			)
		);

		$ghost_id = 9000001;
		update_user_meta( $ghost_id, 'wp-approve-user', 'pending' );

		$fired = 0;
		add_action(
			'wpau_approve',
			static function () use ( &$fired ) {
				++$fired;
			}
		);

		$instance = new Obenland_Wp_Approve_User();
		$instance->auto_approve_user( $ghost_id );

		delete_user_meta( $ghost_id, 'wp-approve-user' );

		$this->assertSame( 0, $fired );
	}

	/**
	 * Empty rule values (after sanitize) return false from the matcher.
	 *
	 * @covers ::auto_approve_rule_matches
	 */
	public function test_rule_matches_returns_false_for_empty_domain_value() {
		$this->store_rules(
			array(
				array(
					'type'  => 'email_domain',
					'value' => '@', /* Sanitizes to an empty string. */
				),
			)
		);

		$user = $this->make_subscriber( 'someone@example.test' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		$instance = new Obenland_Wp_Approve_User();
		$instance->auto_approve_user( $user->ID );

		$this->assertSame( 'pending', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
	}

	/**
	 * Unknown rule types return false instead of throwing.
	 *
	 * @covers ::auto_approve_user
	 * @covers ::auto_approve_rule_matches
	 */
	public function test_rule_matches_returns_false_for_unknown_rule_type() {
		$filter = static function () {
			return array(
				array(
					'type'  => 'nonsense',
					'value' => 'anything',
				),
			);
		};
		add_filter( 'wpau_auto_approve_rules', $filter );

		$user = $this->make_subscriber( 'someone@example.test' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		try {
			$instance = new Obenland_Wp_Approve_User();
			$instance->auto_approve_user( $user->ID );
		} finally {
			remove_filter( 'wpau_auto_approve_rules', $filter );
		}

		$this->assertSame( 'pending', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
	}

	/**
	 * Sanitize_email_domain() returns an empty string for empty input.
	 *
	 * @covers ::sanitize_email_domain
	 */
	public function test_sanitize_email_domain_returns_empty_on_empty_input() {
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_email_domain( '' ) );
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_email_domain( '   ' ) );
	}

	/**
	 * Rejects values that don't look like a bare domain.
	 *
	 * @covers ::sanitize_email_domain
	 */
	public function test_sanitize_email_domain_rejects_malformed_values() {
		/* Internal whitespace. */
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_email_domain( 'bad domain.test' ) );
		/* Still contains an @ after the leading-@ strip. */
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_email_domain( 'user@example.test' ) );
		/* No dot at all — not a domain. */
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_email_domain( 'localhost' ) );
	}

	/**
	 * Returns the normalized domain on the happy path.
	 *
	 * @covers ::sanitize_email_domain
	 */
	public function test_sanitize_email_domain_normalises_valid_input() {
		$this->assertSame(
			'example.test',
			Obenland_Wp_Approve_User::sanitize_email_domain( '  @Example.TEST ' )
		);
	}

	/**
	 * Sanitize_ip_range() accepts IPv4/IPv6 single addresses and IPv4 CIDR blocks.
	 *
	 * @covers ::sanitize_ip_range
	 */
	public function test_sanitize_ip_range_accepts_valid_inputs() {
		$this->assertSame( '203.0.113.7', Obenland_Wp_Approve_User::sanitize_ip_range( '203.0.113.7' ) );
		$this->assertSame( '203.0.113.7', Obenland_Wp_Approve_User::sanitize_ip_range( ' 203.0.113.7 ' ) );
		$this->assertSame( '192.168.1.0/24', Obenland_Wp_Approve_User::sanitize_ip_range( '192.168.1.0/24' ) );
		$this->assertSame( '2001:db8::1', Obenland_Wp_Approve_User::sanitize_ip_range( '2001:db8::1' ) );
		$this->assertSame( '0.0.0.0/0', Obenland_Wp_Approve_User::sanitize_ip_range( '0.0.0.0/0' ) );
	}

	/**
	 * Sanitize_ip_range() rejects malformed addresses, non-numeric prefixes, and out-of-range prefixes.
	 *
	 * @covers ::sanitize_ip_range
	 */
	public function test_sanitize_ip_range_rejects_invalid_inputs() {
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_ip_range( '' ) );
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_ip_range( 'not an ip' ) );
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_ip_range( '999.999.999.999' ) );
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_ip_range( '192.168.1.0/abc' ) );
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_ip_range( '192.168.1.0/33' ) );
		/* IPv6 CIDR is not supported in v13. */
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_ip_range( '2001:db8::/32' ) );
	}

	/**
	 * Ip_in_range() matches single IPs exactly and CIDR blocks via prefix math.
	 *
	 * @covers ::ip_in_range
	 */
	public function test_ip_in_range_matches_expected_cases() {
		$this->assertTrue( Obenland_Wp_Approve_User::ip_in_range( '203.0.113.7', '203.0.113.7' ) );
		$this->assertFalse( Obenland_Wp_Approve_User::ip_in_range( '203.0.113.8', '203.0.113.7' ) );

		/* Different spellings of the same IPv6 address. */
		$this->assertTrue( Obenland_Wp_Approve_User::ip_in_range( '2001:db8::1', '2001:0DB8:0:0:0:0:0:1' ) );
		$this->assertFalse( Obenland_Wp_Approve_User::ip_in_range( '2001:db8::2', '2001:db8::1' ) );

		$this->assertTrue( Obenland_Wp_Approve_User::ip_in_range( '192.168.1.1', '192.168.1.0/24' ) );
		$this->assertTrue( Obenland_Wp_Approve_User::ip_in_range( '192.168.1.255', '192.168.1.0/24' ) );
		$this->assertFalse( Obenland_Wp_Approve_User::ip_in_range( '192.168.2.1', '192.168.1.0/24' ) );

		/* Prefix 0 matches every IPv4 address. */
		$this->assertTrue( Obenland_Wp_Approve_User::ip_in_range( '8.8.8.8', '0.0.0.0/0' ) );

		/* IPv6 tested against a CIDR range returns false (IPv4-only matcher). */
		$this->assertFalse( Obenland_Wp_Approve_User::ip_in_range( '2001:db8::1', '192.168.1.0/24' ) );
	}

	/**
	 * A /32 CIDR block must match only the exact host and nothing else.
	 *
	 * Protects the "single host written as a CIDR" idiom that admins
	 * sometimes use for parity with allowlist formats.
	 *
	 * @covers ::ip_in_range
	 */
	public function test_ip_in_range_slash_32_matches_exact_host_only() {
		$this->assertTrue( Obenland_Wp_Approve_User::ip_in_range( '10.0.0.5', '10.0.0.5/32' ) );
		$this->assertFalse( Obenland_Wp_Approve_User::ip_in_range( '10.0.0.6', '10.0.0.5/32' ) );
		$this->assertFalse( Obenland_Wp_Approve_User::ip_in_range( '10.0.0.4', '10.0.0.5/32' ) );
	}

	/**
	 * A /1 CIDR block exercises the `& 0xFFFFFFFF` sign-extension guard.
	 *
	 * Without the mask, `-1 << 31` produces a negative PHP_INT on 64-bit
	 * builds and the comparison against `ip2long` (which always returns
	 * an unsigned 32-bit value as an int) would fail for IPs in the
	 * upper half of the address space.
	 *
	 * @covers ::ip_in_range
	 */
	public function test_ip_in_range_slash_1_respects_sign_extension_guard() {
		/* Upper half of the IPv4 space: bit 31 is set. */
		$this->assertTrue( Obenland_Wp_Approve_User::ip_in_range( '128.0.0.1', '128.0.0.0/1' ) );
		$this->assertTrue( Obenland_Wp_Approve_User::ip_in_range( '200.200.200.200', '128.0.0.0/1' ) );
		$this->assertTrue( Obenland_Wp_Approve_User::ip_in_range( '255.255.255.255', '128.0.0.0/1' ) );

		/* Lower half: bit 31 is clear. */
		$this->assertFalse( Obenland_Wp_Approve_User::ip_in_range( '127.255.255.255', '128.0.0.0/1' ) );
		$this->assertFalse( Obenland_Wp_Approve_User::ip_in_range( '10.0.0.1', '128.0.0.0/1' ) );
		$this->assertFalse( Obenland_Wp_Approve_User::ip_in_range( '0.0.0.0', '128.0.0.0/1' ) );
	}

	/**
	 * An ip_range rule is checked against the IP of the registration request, which isn't stored.
	 *
	 * @covers ::auto_approve_user
	 * @covers ::auto_approve_rule_matches
	 * @dataProvider data_ip_range_rule
	 *
	 * @param string|null $remote_addr IP of the request, or null when there is none.
	 * @param string      $expected    Resulting approval status.
	 */
	public function test_ip_range_rule_checks_the_request_ip( ?string $remote_addr, string $expected ) {
		$this->store_rules(
			array(
				array(
					'type'  => 'ip_range',
					'value' => '192.168.1.0/24',
				),
			)
		);
		( new Obenland_Wp_Approve_User() )->plugins_loaded();

		if ( null === $remote_addr ) {
			unset( $_SERVER['REMOTE_ADDR'] );
		} else {
			$_SERVER['REMOTE_ADDR'] = $remote_addr;
		}

		$user = $this->make_subscriber( 'inside@example.test' );

		$this->assertSame( $expected, Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
		$this->assertSame( '', get_user_meta( $user->ID, 'wp-approve-user-ip', true ) );
	}

	/**
	 * Data provider for test_ip_range_rule_checks_the_request_ip.
	 *
	 * @return array[]
	 */
	public function data_ip_range_rule(): array {
		return array(
			'inside the range'  => array( '192.168.1.42', 'approved' ),
			'outside the range' => array( '192.168.2.42', 'pending' ),
			'invalid IP'        => array( 'not-an-ip', 'pending' ),
			'no IP'             => array( null, 'pending' ),
		);
	}

	/**
	 * Someone who registers and is auto-approved gets one email in their language, and the admin another.
	 *
	 * @covers ::auto_approve_user
	 */
	public function test_auto_approved_registration_emails_the_user_once() {
		$this->store_rules(
			array(
				array(
					'type'  => 'email_domain',
					'value' => 'example.test',
				),
			)
		);
		( new Obenland_Wp_Approve_User() )->plugins_loaded();
		reset_phpmailer_instance();

		// The default sender is invalid on localhost and keeps core from sending.
		$sender = static function () {
			return 'wordpress@example.test';
		};
		add_filter( 'wp_mail_from', $sender );

		$locales        = array();
		$record_locales = static function ( $mail ) use ( &$locales ) {
			$locales[] = get_locale();
			return $mail;
		};
		add_filter( 'wp_mail', $record_locales );

		$_COOKIE['wp_lang'] = 'de_DE';
		$user_id            = register_new_user( 'newhire', 'newhire@example.test' );

		unset( $_COOKIE['wp_lang'] );
		remove_filter( 'wp_mail', $record_locales );
		remove_filter( 'wp_mail_from', $sender );

		$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( $user_id ) );

		$recipients = array();
		foreach ( tests_retrieve_phpmailer_instance()->mock_sent as $mail ) {
			$recipients[] = $mail['to'][0][0];
		}
		$this->assertSame( array( 'newhire@example.test', get_option( 'admin_email' ) ), $recipients );
		$this->assertSame( array( 'de_DE', 'en_US' ), $locales );
	}


	/**
	 * An email_suffix rule catches any address ending in the normalized suffix.
	 *
	 * @covers ::auto_approve_user
	 * @covers ::auto_approve_rule_matches
	 * @covers ::sanitize_email_suffix
	 */
	public function test_email_suffix_rule_approves_matching_user() {
		$this->store_rules(
			array(
				array(
					'type'  => 'email_suffix',
					'value' => '.edu',
				),
			)
		);

		$user = $this->make_subscriber( 'student@mit.edu' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		$instance = new Obenland_Wp_Approve_User();
		$instance->auto_approve_user( $user->ID );

		$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
	}

	/**
	 * Sanitize_email_suffix() rejects values without a leading `.` or `@`.
	 *
	 * @covers ::sanitize_email_suffix
	 */
	public function test_sanitize_email_suffix_validates_leading_anchor() {
		$this->assertSame( '.edu', Obenland_Wp_Approve_User::sanitize_email_suffix( '.edu' ) );
		$this->assertSame( '@example.com', Obenland_Wp_Approve_User::sanitize_email_suffix( '@example.com' ) );
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_email_suffix( 'edu' ) );
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_email_suffix( 'example.com' ) );
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_email_suffix( '.bad suffix' ) );
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_email_suffix( '' ) );
		$this->assertSame( '', Obenland_Wp_Approve_User::sanitize_email_suffix( '.' ) );
	}




	/**
	 * Rule matcher rejects an `email_suffix` rule whose value can't be sanitized.
	 *
	 * @covers ::auto_approve_rule_matches
	 */
	public function test_email_suffix_rule_with_invalid_value_does_not_match() {
		$filter = static function () {
			return array(
				array(
					'type'  => 'email_suffix',
					'value' => 'edu', /* Missing leading . or @. */
				),
			);
		};
		add_filter( 'wpau_auto_approve_rules', $filter );

		$user = $this->make_subscriber( 'student@mit.edu' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		try {
			$instance = new Obenland_Wp_Approve_User();
			$instance->auto_approve_user( $user->ID );
			$this->assertSame( 'pending', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
		} finally {
			remove_filter( 'wpau_auto_approve_rules', $filter );
		}
	}

	/**
	 * Rule matcher rejects an `ip_range` rule whose value can't be sanitized.
	 *
	 * @covers ::auto_approve_rule_matches
	 */
	public function test_ip_range_rule_with_invalid_value_does_not_match() {
		$filter = static function () {
			return array(
				array(
					'type'  => 'ip_range',
					'value' => '999.999.999.999',
				),
			);
		};
		add_filter( 'wpau_auto_approve_rules', $filter );

		$user = $this->make_subscriber( 'garbage-ip@example.test' );
		update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

		try {
			$instance = new Obenland_Wp_Approve_User();
			$instance->auto_approve_user( $user->ID );
			$this->assertSame( 'pending', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
		} finally {
			remove_filter( 'wpau_auto_approve_rules', $filter );
		}
	}

	/**
	 * Auto_approve_user coerces a non-array stored rules value to an empty list.
	 *
	 * @covers ::auto_approve_user
	 */
	public function test_auto_approve_user_handles_non_array_rules() {
		$filter = static function ( $defaults ) {
			unset( $defaults['auto_approve_rules'] );
			return $defaults;
		};
		add_filter( 'wpau_default_options', $filter );

		try {
			update_option(
				'wp-approve-user',
				array(
					'wpau-send-approve-email'   => false,
					'wpau-send-unapprove-email' => false,
					'wpau-approve-email'        => '',
					'wpau-unapprove-email'      => '',
					'auto_approve_rules'        => 'not-an-array',
				)
			);

			$user = $this->make_subscriber( 'nomatch@example.test' );
			update_user_meta( $user->ID, 'wp-approve-user', 'pending' );

			$instance = new Obenland_Wp_Approve_User();
			$instance->auto_approve_user( $user->ID );

			$this->assertSame( 'pending', Obenland_Wp_Approve_User::read_status_raw( $user->ID ) );
		} finally {
			remove_filter( 'wpau_default_options', $filter );
		}
	}
}
