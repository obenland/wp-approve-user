<?php
/**
 * Coverage merger.
 *
 * Combines the dumps from the single-site and multisite test runs, and from
 * loading the plugin before each of them (see tests/bootstrap.php), into one
 * Clover XML report plus a text summary, and fails when they leave a line
 * uncovered.
 *
 * Usage: php tests/merge-coverage.php <out.xml> <dump.cov>...
 *
 * @package wp-approve-user
 */

// Bootstrap Composer so the php-code-coverage classes are available.
require __DIR__ . '/../vendor/autoload.php';

if ( $argc < 3 ) {
	fwrite( STDERR, "Usage: php tests/merge-coverage.php <out.xml> <dump.cov>...\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite -- CLI helper, WP_Filesystem isn't bootstrapped.
	exit( 1 );
}

$out_path = $argv[1];
$merged   = null;

foreach ( array_slice( $argv, 2 ) as $cov_path ) {
	if ( ! is_file( $cov_path ) || ! is_readable( $cov_path ) ) {
		fwrite( STDERR, "merge-coverage: missing or unreadable coverage dump: {$cov_path}\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite -- CLI helper, WP_Filesystem isn't bootstrapped.
		exit( 1 );
	}

	$coverage = require $cov_path;

	if ( ! $coverage instanceof SebastianBergmann\CodeCoverage\CodeCoverage ) {
		fwrite( STDERR, "merge-coverage: this dump did not return a CodeCoverage instance: {$cov_path}\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite -- CLI helper, WP_Filesystem isn't bootstrapped.
		exit( 1 );
	}

	if ( null === $merged ) {
		$merged = $coverage;
	} else {
		$merged->merge( $coverage );
	}
}

( new SebastianBergmann\CodeCoverage\Report\Clover() )->process( $merged, $out_path );
// phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- Plain-text coverage summary emitted to stdout.
echo ( new SebastianBergmann\CodeCoverage\Report\Text( 50, 50, false, false ) )->process( $merged, false );

$uncovered = array();
foreach ( $merged->getData()->lineCoverage() as $file => $lines ) {
	foreach ( $lines as $line => $tests ) {
		if ( array() === $tests ) {
			$uncovered[] = "{$file}:{$line}";
		}
	}
}

if ( $uncovered ) {
	fwrite( STDERR, "merge-coverage: no test runs these lines:\n" . implode( "\n", $uncovered ) . "\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite -- CLI helper, WP_Filesystem isn't bootstrapped.
	exit( 1 );
}
