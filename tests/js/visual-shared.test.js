const test = require( 'node:test' );
const assert = require( 'node:assert/strict' );
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const vm = require( 'node:vm' );

function load() {
	const window = {
		pbb: { breakpoints: { desktop: 0, tablet: 1024, mobile: 767 }, states: { base: '', hover: ':hover', focus: ':focus-visible' }, doAction() {} },
		gtPbApiSettings: { sharedClasses: { properties: [ 'color', 'padding' ], canManage: true } },
		console,
	};
	window.wp = { element: {}, apiFetch: null };
	const context = vm.createContext( { window, setTimeout, clearTimeout, Promise, JSON } );
	vm.runInContext( fs.readFileSync( path.join( __dirname, '../../assets/js/visual-shared.js' ), 'utf8' ), context );
	return window.gtPbShared;
}

test( 'compile matches the server: desktop plain, smaller screens !important', () => {
	const S = load();
	const css = S.compile( { slug: 'btn-1a2b', rules: { desktop: { base: { color: '#111', padding: '8px' }, hover: { color: '#000' } }, mobile: { base: { padding: '4px' } } } } );
	assert.equal( css, '.pbb-class-btn-1a2b{color:#111;padding:8px;}.pbb-class-btn-1a2b:hover{color:#000;}@media(max-width:767px){.pbb-class-btn-1a2b{padding:4px!important;}}' );
} );

test( 'classesIn finds shared classes in class attributes only', () => {
	const S = load();
	const html = '<a class="btn pbb-class-btn-1a2b" href="#pbb-class-nope">x</a><p class=\'pbb-class-text-9\'>y</p><span data-x="pbb-class-z">z</span>';
	assert.deepEqual( JSON.parse( JSON.stringify( S.classesIn( html ).sort() ) ), [ 'pbb-class-btn-1a2b', 'pbb-class-text-9' ] );
	assert.equal( S.slugOf( 'pbb-class-btn-1a2b' ), 'btn-1a2b' );
	assert.equal( S.slugOf( 'btn' ), null );
} );

test( 'setRules refuses properties and values the server would drop', () => {
	const S = load();
	S.records().x = { id: 1, slug: 'x', title: 'X', rules: {}, hash: 'h' };
	assert.equal( S.setRules( 'x', 'desktop', 'base', { margin: '0' } ), false );
	assert.equal( S.setRules( 'x', 'desktop', 'base', { color: 'url(a.png)' } ), false );
	assert.equal( S.setRules( 'x', 'desktop', 'base', { color: 'red' } ), true );
	assert.deepEqual( JSON.parse( JSON.stringify( S.get( 'x' ).rules ) ), { desktop: { base: { color: 'red' } } } );
	assert.equal( S.setRules( 'x', 'desktop', 'base', { color: null } ), true );
	assert.deepEqual( JSON.parse( JSON.stringify( S.get( 'x' ).rules ) ), {} );
} );

test( 'empty rules from PHP ([]) still accept new rules', () => {
	const S = load();
	S.records().y = { id: 2, slug: 'y', title: 'Y', rules: [], hash: 'h' };
	// load() normalizes; records set directly are normalized on first write.
	assert.equal( S.setRules( 'y', 'desktop', 'base', { color: 'red' } ), true );
	assert.equal( JSON.stringify( S.get( 'y' ).rules ), '{"desktop":{"base":{"color":"red"}}}' );
} );
