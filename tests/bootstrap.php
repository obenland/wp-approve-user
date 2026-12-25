<?php
/**
 * PHPUnit bootstrap file for setting up WordPress testing.
 *
 * @package wp-approve-user
 */

define( 'TESTS_PLUGIN_DIR', dirname( __DIR__ ) );

// No test may depend on another server.
define( 'WP_HTTP_BLOCK_EXTERNAL', true );

// Determine correct location for plugins directory to use.
if ( false !== getenv( 'WP_PLUGIN_DIR' ) ) {
	define( 'WP_PLUGIN_DIR', getenv( 'WP_PLUGIN_DIR' ) );
} else {
	define( 'WP_PLUGIN_DIR', dirname( TESTS_PLUGIN_DIR ) );
}

// Load Composer dependencies if applicable.
if ( file_exists( TESTS_PLUGIN_DIR . '/vendor/autoload.php' ) ) {
	require_once TESTS_PLUGIN_DIR . '/vendor/autoload.php';
}

// Detect where to load the WordPress tests environment from.
if ( false !== getenv( 'WP_TESTS_DIR' ) ) {
	$_tests_dir = getenv( 'WP_TESTS_DIR' );
} elseif ( false !== getenv( 'WP_DEVELOP_DIR' ) ) {
	$_tests_dir = getenv( 'WP_DEVELOP_DIR' ) . '/tests/phpunit';
} elseif ( false !== getenv( 'WP_PHPUNIT__DIR' ) ) {
	$_tests_dir = getenv( 'WP_PHPUNIT__DIR' );
} elseif ( file_exists( TESTS_PLUGIN_DIR . '/../../../../tests/phpunit/includes/functions.php' ) ) {
	$_tests_dir = TESTS_PLUGIN_DIR . '/../../../../tests/phpunit';
} else { // Fallback.
	$_tests_dir = '/tmp/wordpress-tests-lib';
}

// Force plugin to be active.
$GLOBALS['wp_tests_options'] = array(
	'active_plugins' => array( basename( TESTS_PLUGIN_DIR ) . '/load.php' ),
);

// Give access to tests_add_filter() function.
require_once $_tests_dir . '/includes/functions.php';

/**
 * Manually loads the plugin under test into the WP test harness.
 */
function _manually_load_plugin() {
	global $wpau_db_version;

	$root = dirname( __DIR__ );

	require_once $root . '/tests/class-wpau-redirect-exception.php';

	/*
	 * Load the entry file with registration turned off, which is the only case
	 * that includes noop.php. Everything else loads either way.
	 */
	add_filter( 'pre_option_users_can_register', '__return_zero' );
	require_once $root . '/wp-approve-user.php';
	remove_filter( 'pre_option_users_can_register', '__return_zero' );

	/*
	 * The entry file also queues wp_approve_user_instantiate on plugins_loaded.
	 * Keeping that hook would globally register the main class' filters, which
	 * would change user_register behaviour for every test. Each test that needs
	 * the class creates its own instance explicitly, so we can unhook it here.
	 */
	remove_action( 'plugins_loaded', 'wp_approve_user_instantiate', 0 );
}
tests_add_filter( 'muplugins_loaded', '_manually_load_plugin' );

$_coverage_file = getenv( 'BOOTSTRAP_COVERAGE' );

// PHPUnit only counts lines that run during a test, so count those that run while the plugin loads here.
if ( $_coverage_file ) {
	$_filter = new SebastianBergmann\CodeCoverage\Filter();
	$_filter->includeFiles( glob( TESTS_PLUGIN_DIR . '/*.php' ) );

	$_coverage = new SebastianBergmann\CodeCoverage\CodeCoverage(
		( new SebastianBergmann\CodeCoverage\Driver\Selector() )->forLineCoverage( $_filter ),
		$_filter
	);
	$_coverage->start( 'bootstrap' );
}

// Start up the WP testing environment.
require $_tests_dir . '/includes/bootstrap.php';

if ( $_coverage_file ) {
	$_coverage->stop();
	( new SebastianBergmann\CodeCoverage\Report\PHP() )->process( $_coverage, $_coverage_file );
}
