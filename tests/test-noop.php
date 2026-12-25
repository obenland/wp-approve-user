<?php
/**
 * Tests for noop.php (disabled-registration fallback).
 *
 * @package wp-approve-user
 */

/**
 * Covers noop.php functions.
 */
class WPAU_Noop_Test extends WP_UnitTestCase {

	/**
	 * Returns the filtered value unchanged when registration is being turned off.
	 *
	 * @covers ::wpau_whitelist_users
	 */
	public function test_whitelist_users_returns_value_unchanged_when_falsy() {
		$this->assertSame( 0, wpau_whitelist_users( 0 ) );
		$this->assertFalse( wpau_whitelist_users( false ) );
	}

	/**
	 * Turning registration on approves users without a status, and keeps everyone else's.
	 *
	 * @covers ::wpau_whitelist_users
	 */
	public function test_whitelist_users_only_approves_users_without_a_status() {
		$user_one = self::factory()->user->create();
		$user_two = self::factory()->user->create();

		delete_user_meta( $user_one, 'wp-approve-user' );
		update_user_meta( $user_two, 'wp-approve-user', 'pending' );

		$this->assertSame( 1, wpau_whitelist_users( 1 ) );
		$this->assertSame( 'approved', Obenland_Wp_Approve_User::read_status_raw( $user_one ) );
		$this->assertSame( 'pending', Obenland_Wp_Approve_User::read_status_raw( $user_two ) );
		$this->assertSame( '1', get_user_meta( $user_one, 'wp-approve-user-mail-sent', true ) );
	}

	/**
	 * Asks admins to turn on registration, except on the Options screens where they would do so.
	 *
	 * @covers ::wpau_settings_errors
	 * @dataProvider data_registration_notice
	 *
	 * @param string $role     Role of the current user.
	 * @param string $screen   Current screen.
	 * @param bool   $expected Whether the notice shows.
	 */
	public function test_registration_notice( string $role, string $screen, bool $expected ) {
		wp_set_current_user( self::factory()->user->create( array( 'role' => $role ) ) );
		set_current_screen( $screen );

		$output = get_echo( 'wpau_settings_errors' );

		$this->assertSame( $expected ? 1 : 0, substr_count( $output, 'enable user registrations</a>' ) );
	}

	/**
	 * Data provider for test_registration_notice.
	 *
	 * @return array[]
	 */
	public function data_registration_notice(): array {
		return array(
			'admin on the Users screen'      => array( 'administrator', 'users', true ),
			'admin on an Options screen'     => array( 'administrator', 'options-general', false ),
			'subscriber on the Users screen' => array( 'subscriber', 'users', false ),
		);
	}
}
