/**
 * Lists the code in js/ that no test in the last `npm run test:e2e` ran, and fails if there is any.
 *
 * Counts what Chromium reports: statements, functions, and both sides of written branches. An `if`
 * without an `else` counts as covered even when its condition was always true.
 */
const fs = require( 'node:fs' );
const path = require( 'node:path' );

/** Folder of the plugin. */
const ROOT = path.resolve( __dirname, '../..' );

/** Folder with the files that the tests leave behind. */
const RESULTS = path.join( ROOT, 'test-results' );

/** What Chromium reported for each script on each page. */
const entries = fs
	.readdirSync( RESULTS )
	.map( ( dir ) => path.join( RESULTS, dir, 'js-coverage.jsonl' ) )
	.filter( ( file ) => fs.existsSync( file ) )
	.flatMap( ( file ) =>
		fs.readFileSync( file, 'utf8' ).split( '\n' ).filter( Boolean )
	)
	.map( ( line ) => JSON.parse( line ) );

/** Places in the code that no test runs. */
const uncovered = [];

for ( const file of fs.readdirSync( path.join( ROOT, 'js' ) ) ) {
	if ( file.endsWith( '.min.js' ) ) {
		continue;
	}

	const source = fs.readFileSync( path.join( ROOT, 'js', file ), 'utf8' );
	const ran = new Array( source.length ).fill( false );

	for ( const { url, functions } of entries ) {
		if ( path.basename( new URL( url ).pathname ) !== file ) {
			continue;
		}

		// Inner ranges follow the ranges around them, so the last one that applies counts.
		const counts = new Array( source.length ).fill( 0 );
		for ( const { ranges } of functions ) {
			for ( const { startOffset, endOffset, count } of ranges ) {
				counts.fill( count, startOffset, endOffset );
			}
		}
		counts.forEach( ( count, i ) => ( ran[ i ] ||= count > 0 ) );
	}

	for ( let start = 0; start < source.length; start++ ) {
		if ( ran[ start ] ) {
			continue;
		}

		let end = start;
		while ( end < source.length && ! ran[ end ] ) {
			end++;
		}

		const code = source.slice( start, end );
		if ( /[^\s{}();]/.test( code ) ) {
			const line = source
				.slice( 0, start + code.search( /\S/ ) )
				.split( '\n' ).length;
			uncovered.push(
				`js/${ file }:${ line }  ${ code
					.replace( /\s+/g, ' ' )
					.trim()
					.slice( 0, 100 ) }`
			);
		}
		start = end;
	}
}

if ( uncovered.length ) {
	console.error( `No test runs this code:\n${ uncovered.join( '\n' ) }` );
	process.exit( 1 );
}

console.log( 'The tests run all code in js/.' );
