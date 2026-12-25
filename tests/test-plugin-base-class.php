<?php
/**
 * Tests for class-obenland-wp-plugins-v5.php.
 *
 * @package wp-approve-user
 */

declare( strict_types = 1 );

require_once __DIR__ . '/fixtures/news-feed.php';

/**
 * Covers what the shared base class adds to the Plugins screen and the settings page.
 *
 * @coversDefaultClass Obenland_Wp_Plugins_V5
 */
class WPAU_Plugin_Base_Class_Test extends WP_UnitTestCase {

	/**
	 * The Plugins screen links to the donation page in this plugin's row, and in no other.
	 *
	 * @covers ::__construct
	 * @covers ::set_donate_link
	 * @covers ::parent_plugins_loaded
	 * @covers ::plugin_row_meta
	 * @covers ::sanitize_method
	 */
	public function test_donate_link_only_shows_in_the_row_of_this_plugin(): void {
		( new Obenland_Wp_Approve_User() )->parent_plugins_loaded();

		// phpcs:disable WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- Core hook.
		$own_row   = apply_filters( 'plugin_row_meta', array(), 'wp-approve-user/wp-approve-user.php', array(), 'all' );
		$other_row = apply_filters( 'plugin_row_meta', array(), 'akismet/akismet.php', array(), 'all' );
		// phpcs:enable WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound

		$this->assertSame(
			array( '<a href="https://www.paypal.com/cgi-bin/webscr?cmd=_s-xclick&hosted_button_id=G65Y5CM3HVRNY" target="_blank" title="Donate">Donate</a>' ),
			$own_row
		);
		$this->assertSame( array(), $other_row );
	}

	/**
	 * Callbacks run at the priority they ask for, so auto-approval comes after the status is set.
	 *
	 * @covers ::hook
	 */
	public function test_hook_uses_the_given_priority_and_method(): void {
		$instance = new Obenland_Wp_Approve_User();
		$instance->plugins_loaded();

		$this->assertSame( 10, has_action( 'user_register', array( $instance, 'user_register' ) ) );
		$this->assertSame( 20, has_action( 'user_register', array( $instance, 'auto_approve_user' ) ) );
	}

	/**
	 * The donation box names this plugin and links to its page.
	 *
	 * @covers ::donate_box
	 */
	public function test_donate_box_names_the_plugin(): void {
		$html = get_echo( array( new Obenland_Wp_Approve_User(), 'donate_box' ) );

		$this->assertStringContainsString( 'All donations are used to improve WP Approve User,', $html );
		$this->assertStringContainsString( 'name="hosted_button_id" value="G65Y5CM3HVRNY"', $html );
		$this->assertStringContainsString( 'href="' . esc_url( get_plugin_data( dirname( __DIR__ ) . '/wp-approve-user.php' )['PluginURI'] ) . '"', $html );
	}

	/**
	 * The news box links the latest five posts, with campaign parameters in place of the fragment.
	 *
	 * @covers ::feed_box
	 */
	public function test_feed_box_links_the_latest_five_posts(): void {
		$items = '';
		foreach ( range( 1, 6 ) as $number ) {
			$items .= "<item><title>Post {$number}</title><link>https://example.org/{$number}/#comments</link></item>";
		}
		wpau_store_news_feed( $items );

		$html = get_echo( array( new Obenland_Wp_Approve_User(), 'feed_box' ) );

		$this->assertSame( 5, substr_count( $html, 'class="rsswidget"' ) );
		$this->assertStringContainsString(
			'<a class="rsswidget" href="https://example.org/1/#utm_source=WordPress&#038;utm_medium=sidebannerpostbox&#038;utm_term=rssitem&#038;utm_campaign=wp-approve-user">Post 1</a>',
			$html
		);
	}

	/**
	 * The news box says so when the feed has no posts.
	 *
	 * @covers ::feed_box
	 */
	public function test_feed_box_without_posts(): void {
		if ( version_compare( get_bloginfo( 'version' ), '6.9', '<' ) ) {
			$this->markTestSkipped( 'Before WordPress 6.9, an empty feed is loaded from the live site again.' );
		}

		wpau_store_news_feed( '' );

		$html = get_echo( array( new Obenland_Wp_Approve_User(), 'feed_box' ) );

		$this->assertStringContainsString( 'No news items, feed might be broken...', $html );
		$this->assertStringNotContainsString( 'class="rsswidget"', $html );
	}

	/**
	 * The settings page has no news box when the feed can't be loaded.
	 *
	 * The bootstrap turns off requests to other servers, so loading the feed fails.
	 *
	 * @covers ::feed_box
	 */
	public function test_feed_box_is_empty_when_the_feed_is_unavailable(): void {
		$this->assertSame( '', get_echo( array( new Obenland_Wp_Approve_User(), 'feed_box' ) ) );
	}
}
