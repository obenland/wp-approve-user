<?php
/**
 * Stored copy of the author's news feed, so no test loads it from the live site.
 *
 * @package wp-approve-user
 */

declare( strict_types = 1 );

/**
 * Stores a feed where fetch_feed() keeps feeds it has already downloaded.
 *
 * @param string $items RSS `<item>` elements.
 */
function wpau_store_news_feed( string $items ): void {
	require_once ABSPATH . WPINC . '/class-simplepie.php';
	require_once ABSPATH . WPINC . '/class-wp-feed-cache-transient.php';

	$feed = new SimplePie();
	$feed->set_raw_data( '<?xml version="1.0"?><rss version="2.0"><channel><title>News</title>' . $items . '</channel></rss>' );
	$feed->init();

	$url = 'https://konstantin.obenland.it/feed/';
	// WordPress 6.4 names stored feeds after the URL's hash and has no method for it.
	$name = method_exists( $feed, 'get_cache_filename' ) ? $feed->get_cache_filename( $url ) : md5( $url );

	( new WP_Feed_Cache_Transient( '', $name, 'spc' ) )->save(
		array_merge(
			$feed->data,
			array(
				'build'                   => SimplePie_Misc::get_build(),
				'__cache_expiration_time' => time() + HOUR_IN_SECONDS,
			)
		)
	);
}
