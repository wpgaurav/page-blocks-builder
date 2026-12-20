const test = require( 'node:test' );
const assert = require( 'node:assert/strict' );
const fs = require( 'node:fs' );
const path = require( 'node:path' );
const vm = require( 'node:vm' );

const source = fs.readFileSync( path.join( __dirname, '../../assets/js/visual-shared.js' ), 'utf8' );
const plain = ( value ) => JSON.parse( JSON.stringify( value ) );

/**
 * Load visual-shared.js with fake timers and a scripted apiFetch. Each
 * request waits in `requests` until the test answers it.
 */
function load( options = {} ) {
	const timers = new Map();
	let nextTimer = 1;
	const requests = [];
	const actions = [];
	const window = {
		pbb: {
			breakpoints: { desktop: 0, tablet: 1024, mobile: 767 },
			states: { base: '', hover: ':hover', focus: ':focus-visible' },
			doAction( name, ...args ) { actions.push( [ name, ...args ] ); },
		},
		gtPbApiSettings: { sharedClasses: { properties: options.properties || [ 'color', 'padding' ], canManage: true } },
		console,
	};
	window.wp = {
		element: {},
		apiFetch: options.noFetch ? null : ( request ) => new Promise( ( resolve, reject ) => {
			requests.push( { request: plain( request ), resolve, reject } );
		} ),
	};
	const context = vm.createContext( {
		window,
		Promise,
		JSON,
		setTimeout( fn, ms ) { const id = nextTimer++; timers.set( id, { fn, ms } ); return id; },
		clearTimeout( id ) { timers.delete( id ); },
		encodeURIComponent,
	} );
	vm.runInContext( source, context );
	const S = window.gtPbShared;
	const flushMicrotasks = () => new Promise( ( resolve ) => setImmediate( resolve ) );
	return {
		S,
		requests,
		actions,
		timers,
		async tick() {
			const due = [ ...timers.entries() ];
			timers.clear();
			due.forEach( ( [ , t ] ) => t.fn() );
			await flushMicrotasks();
		},
		async answer( index, body ) {
			requests[ index ].resolve( body );
			await flushMicrotasks();
		},
		async fail( index, error ) {
			requests[ index ].reject( error );
			await flushMicrotasks();
		},
		posts: () => requests.filter( ( r ) => r.request.method === 'POST' ),
	};
}

function seed( S, slug, rules = {} ) {
	S.records()[ slug ] = { id: 7, slug, title: slug, rules, hash: 'h0' };
}

test( 'compile matches the server: desktop plain, smaller screens !important', () => {
	const { S } = load();
	const css = S.compile( { slug: 'btn-1a2b', rules: { desktop: { base: { color: '#111', padding: '8px' }, hover: { color: '#000' } }, mobile: { base: { padding: '4px' } } } } );
	assert.equal( css, '.pbb-class-btn-1a2b{color:#111;padding:8px;}.pbb-class-btn-1a2b:hover{color:#000;}@media(max-width:767px){.pbb-class-btn-1a2b{padding:4px!important;}}' );
} );

test( 'compile follows the server property order, not insertion order', () => {
	const { S } = load( { properties: [ 'display', 'padding', 'color' ] } );
	const css = S.compile( { slug: 'x', rules: { desktop: { base: { color: 'red', padding: '1px', display: 'flex', gone: 'x' } } } } );
	assert.equal( css, '.pbb-class-x{display:flex;padding:1px;color:red;}' );
} );

test( 'classesIn finds shared classes in class attributes only', () => {
	const { S } = load();
	const html = '<a class="btn pbb-class-btn-1a2b" href="#pbb-class-nope">x</a><p class=\'pbb-class-text-9\'>y</p><span data-x="pbb-class-z">z</span><i data-class="pbb-class-data">d</i><b aria-class=pbb-class-aria>b</b>';
	assert.deepEqual( plain( S.classesIn( html ).sort() ), [ 'pbb-class-btn-1a2b', 'pbb-class-text-9' ] );
	assert.deepEqual( plain( S.classesIn( '<div\nclass="pbb-class-a">' ) ), [ 'pbb-class-a' ] );
	assert.equal( S.slugOf( 'pbb-class-btn-1a2b' ), 'btn-1a2b' );
	assert.equal( S.slugOf( 'btn' ), null );
} );

test( 'setRules refuses properties and values the server would drop', () => {
	const { S } = load( { properties: [ 'color', 'padding', 'box-shadow', 'width', 'background', 'background-color' ] } );
	seed( S, 'x' );
	const refused = [
		[ 'margin', '0' ],
		[ 'color', 'url(a.png)' ],
		[ 'color', 'red;display:none' ],
		[ 'color', 'red !important' ],
		[ 'color', 'rgb(0 0 0)' ], // safecss_filter_attr allows only some functions
		[ 'background-color', 'hsl(0 0% 0%)' ],
		[ 'width', 'fit-content(10px)' ],
		[ 'box-shadow', '0 1px 2px rgba(0,0,0,.2)' ],
		[ 'width', 'calc(1px' ], // unbalanced
		[ 'color', 'a=b' ],
		[ 'color', 'a&b' ],
		[ 'color', '   ' ],
		[ 'color', 'x'.repeat( 181 ) ],
		[ 'color', 'é'.repeat( 91 ) ], // 182 bytes
		[ 'color', 'a /* b */' ],
		[ 'color', 'a\\b' ],
	];
	for ( const [ prop, value ] of refused ) {
		assert.equal( S.setRules( 'x', 'desktop', 'base', { [ prop ]: value } ), false, `${ prop }: ${ value }` );
	}
	assert.deepEqual( plain( S.get( 'x' ).rules ), {} );
	const accepted = [
		[ 'color', 'red' ],
		[ 'color', 'var(--primary, #111)' ],
		[ 'width', 'calc(100% - var(--gap))' ],
		[ 'width', 'clamp(1rem, calc(2vw + (1px * 2)), 3rem)' ],
		[ 'padding', 'max(1px, min(2px, 3px))' ],
		[ 'box-shadow', '0 1px 2px var(--shadow)' ],
		[ 'background', 'linear-gradient(red, rgb(0 0 0))' ],
		[ 'color', 'x'.repeat( 180 ) ],
		[ 'color', '  blue  ' ],
	];
	for ( const [ prop, value ] of accepted ) {
		assert.equal( S.setRules( 'x', 'desktop', 'base', { [ prop ]: value } ), true, `${ prop }: ${ value }` );
	}
	assert.equal( S.get( 'x' ).rules.desktop.base.color, 'blue' );
	// One bad value refuses the whole change.
	assert.equal( S.setRules( 'x', 'desktop', 'base', { padding: '1px', color: 'rgb(1,2,3)' } ), false );
	assert.equal( S.get( 'x' ).rules.desktop.base.padding, 'max(1px, min(2px, 3px))' );
	assert.equal( S.setRules( 'x', 'Desktop!', 'base', { color: 'red' } ), false );
	assert.equal( S.setRules( 'x', 'desktop', 'base', { color: null } ), true );
} );

test( 'empty rules from PHP ([]) still accept new rules', () => {
	const { S } = load();
	S.records().y = { id: 2, slug: 'y', title: 'Y', rules: [], hash: 'h' };
	assert.equal( S.setRules( 'y', 'desktop', 'base', { color: 'red' } ), true );
	assert.equal( JSON.stringify( S.get( 'y' ).rules ), '{"desktop":{"base":{"color":"red"}}}' );
} );

test( 'a save whose response reorders keys does not save again', async () => {
	const h = load();
	seed( h.S, 'x' );
	h.S.setRules( 'x', 'desktop', 'base', { padding: '1px' } );
	h.S.setRules( 'x', 'desktop', 'base', { color: 'red' } );
	await h.tick();
	assert.equal( h.posts().length, 1 );
	assert.equal( h.S.status( 'x' ), 'saving' );
	// PHP returns the PROPERTIES order: color before padding.
	await h.answer( 0, { id: 7, slug: 'x', title: 'x', rules: { desktop: { base: { color: 'red', padding: '1px' } } }, hash: 'h1' } );
	await h.tick();
	await h.tick();
	assert.equal( h.posts().length, 1 );
	assert.equal( h.S.status( 'x' ), 'saved' );
	assert.equal( h.S.get( 'x' ).hash, 'h1' );
} );

test( 'edits during a save send exactly one follow-up, with the new hash', async () => {
	const h = load();
	seed( h.S, 'x' );
	h.S.setRules( 'x', 'desktop', 'base', { color: 'red' } );
	await h.tick();
	h.S.setRules( 'x', 'desktop', 'base', { padding: '2px' } );
	await h.tick();
	h.S.setRules( 'x', 'desktop', 'base', { padding: '3px' } );
	await h.tick();
	assert.equal( h.posts().length, 1, 'one save in flight at a time' );
	assert.equal( h.S.status( 'x' ), 'dirty' );
	await h.answer( 0, { id: 7, slug: 'x', title: 'x', rules: { desktop: { base: { color: 'red' } } }, hash: 'h1' } );
	assert.equal( h.posts().length, 2 );
	assert.equal( h.posts()[ 1 ].request.data.hash, 'h1' );
	assert.deepEqual( h.posts()[ 1 ].request.data.rules, { desktop: { base: { color: 'red', padding: '3px' } } } );
	// The local rules were kept, not replaced by the older response.
	assert.equal( h.S.get( 'x' ).rules.desktop.base.padding, '3px' );
	await h.answer( 1, { id: 7, slug: 'x', title: 'x', rules: { desktop: { base: { color: 'red', padding: '3px' } } }, hash: 'h2' } );
	await h.tick();
	assert.equal( h.posts().length, 2 );
	assert.equal( h.S.status( 'x' ), 'saved' );
} );

test( 'a failed save keeps the edits, retries with backoff, then reports an error', async () => {
	const h = load();
	seed( h.S, 'x' );
	const seen = [];
	h.S.subscribe( () => seen.push( h.S.status( 'x' ) ) );
	h.S.setRules( 'x', 'desktop', 'base', { color: 'red' } );
	await h.tick();
	await h.fail( 0, { code: 'rest_error', message: 'Server down', data: { status: 500 } } );
	assert.equal( h.S.status( 'x' ), 'dirty' );
	assert.equal( h.S.lastError( 'x' ), 'Server down' );
	assert.equal( [ ...h.timers.values() ][ 0 ].ms, 1000 );
	await h.tick();
	await h.fail( 1, { code: 'rest_error', message: 'Server down' } );
	assert.equal( [ ...h.timers.values() ][ 0 ].ms, 2000 );
	await h.tick();
	await h.fail( 2, { code: 'rest_error', message: 'Still down' } );
	assert.equal( h.posts().length, 3 );
	assert.equal( h.S.status( 'x' ), 'error' );
	assert.equal( h.S.lastError( 'x' ), 'Still down' );
	assert.equal( h.timers.size, 0, 'gives up after three attempts' );
	assert.deepEqual( plain( h.S.get( 'x' ).rules ), { desktop: { base: { color: 'red' } } } );
	assert.equal( h.actions.filter( ( a ) => a[ 0 ] === 'pbb.sharedClass.error' ).length, 3 );
	assert.ok( seen.includes( 'error' ) );
	// The next edit tries again.
	h.S.setRules( 'x', 'desktop', 'base', { padding: '1px' } );
	await h.tick();
	assert.equal( h.posts().length, 4 );
	await h.answer( 3, { id: 7, slug: 'x', title: 'x', rules: { desktop: { base: { color: 'red', padding: '1px' } } }, hash: 'h1' } );
	assert.equal( h.S.status( 'x' ), 'saved' );
	assert.equal( h.S.lastError( 'x' ), '' );
} );

test( 'a conflict reloads only that class and re-applies the local edits on top', async () => {
	const h = load();
	seed( h.S, 'x', { desktop: { base: { color: 'blue', padding: '1px' } } } );
	seed( h.S, 'other', { desktop: { base: { color: 'green' } } } );
	h.S.setRules( 'other', 'desktop', 'base', { color: 'black' } ); // unsaved edit elsewhere
	h.S.setRules( 'x', 'desktop', 'base', { color: 'red' } );
	await h.tick();
	const xPost = h.requests.findIndex( ( r ) => r.request.method === 'POST' && r.request.data.title === 'x' );
	await h.fail( xPost, { code: 'pbb_class_conflict', message: 'Changed elsewhere', data: { status: 409 } } );
	const get = h.requests.findIndex( ( r ) => ! r.request.method );
	assert.equal( h.requests[ get ].request.path, '/pbb/v1/design-classes?slug=x' );
	// Someone else changed padding and added hover.
	await h.answer( get, [ { id: 7, slug: 'x', title: 'x', rules: { desktop: { base: { color: 'blue', padding: '9px' }, hover: { color: 'navy' } } }, hash: 'h9' } ] );
	const resend = h.requests[ h.requests.length - 1 ];
	assert.equal( resend.request.method, 'POST' );
	assert.equal( resend.request.data.hash, 'h9' );
	assert.deepEqual( resend.request.data.rules, { desktop: { base: { color: 'red', padding: '9px' }, hover: { color: 'navy' } } } );
	assert.equal( h.S.get( 'other' ).rules.desktop.base.color, 'black', 'other classes keep their unsaved edits' );
} );
