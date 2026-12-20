const test = require( 'node:test' );
const assert = require( 'node:assert/strict' );
const fs = require( 'node:fs' );
const path = require( 'node:path' );

const root = path.join( __dirname, '..', '..' );
const docs = fs.readFileSync( path.join( root, 'docs', 'hooks.md' ), 'utf8' );

function files( dir, ext ) {
	return fs.readdirSync( dir, { withFileTypes: true } ).flatMap( ( entry ) => {
		const full = path.join( dir, entry.name );
		if ( entry.isDirectory() ) return files( full, ext );
		return entry.name.endsWith( ext ) ? [ full ] : [];
	} );
}

const php = [ path.join( root, 'page-blocks-builder.php' ), ...files( path.join( root, 'includes' ), '.php' ) ]
	.map( ( f ) => fs.readFileSync( f, 'utf8' ) ).join( '\n' );
const js = files( path.join( root, 'assets', 'js' ), '.js' ).map( ( f ) => fs.readFileSync( f, 'utf8' ) ).join( '\n' );

// Hook names from the first column of the hook tables.
const documented = [ ...docs.matchAll( /^\| `(gt_pb_[a-z0-9_]+|pbb\.[a-zA-Z]+\.[a-zA-Z.]+)`/gm ) ].map( ( m ) => m[ 1 ] );

test( 'docs list hooks', () => {
	assert.ok( documented.length > 30, 'expected the hook tables to be parsed' );
} );

for ( const name of documented ) {
	test( `documented hook ${ name } is fired in code`, () => {
		const escaped = name.replace( /\./g, '\\.' );
		const pattern = name.startsWith( 'pbb.' )
			? new RegExp( `(applyFilters|doAction)\\(\\s*'${ escaped }'` )
			: new RegExp( `(apply_filters|do_action)\\(\\s*'${ escaped }'` );
		assert.match( name.startsWith( 'pbb.' ) ? js : php, pattern );
	} );
}

test( 'every new 4.4 PHP hook is documented', () => {
	const fired = [ ...php.matchAll( /(?:apply_filters|do_action)\(\s*'(gt_pb_[a-z0-9_]+)'/g ) ].map( ( m ) => m[ 1 ] );
	const missing = [ ...new Set( fired ) ].filter( ( name ) => ! docs.includes( '`' + name + '`' ) && ! docs.includes( name.replace( /_[a-z]+$/, '_*' ) ) );
	assert.deepEqual( missing, [] );
} );

test( 'every pbb.* JavaScript hook is documented', () => {
	const fired = [ ...js.matchAll( /(?:applyFilters|doAction)\(\s*'(pbb\.[a-zA-Z.]+)'/g ) ].map( ( m ) => m[ 1 ] );
	const missing = [ ...new Set( fired ) ].filter( ( name ) => ! docs.includes( '`' + name + '`' ) );
	assert.deepEqual( missing, [] );
} );
