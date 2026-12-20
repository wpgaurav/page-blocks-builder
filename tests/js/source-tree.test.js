const test = require( 'node:test' );
const assert = require( 'node:assert/strict' );
const { JSDOM } = require( 'jsdom' );
const T = require( '../../assets/js/source-tree.js' );

const HTML = `<section class="hero" id="top">
  <div class="hero__in">
    <h1 class="hero__title">Hello <em>world</em></h1>
    <p>First</p>
    <p>Second &amp; more</p>
    <img src="a.png" alt="A">
  </div>
</section>`;

test( 'parses elements with paths and offsets', () => {
	const tree = T.parse( HTML );
	assert.equal( tree.nodes.length, 7 );
	const h1 = T.findByPath( tree, [ 0, 0, 0 ] );
	assert.equal( h1.tag, 'h1' );
	assert.equal( HTML.slice( h1.openStart, h1.openEnd ), '<h1 class="hero__title">' );
	assert.equal( HTML.slice( h1.closeStart, h1.closeEnd ), '</h1>' );
	assert.equal( T.getAttribute( h1, 'class' ), 'hero__title' );
	assert.equal( T.findByPath( tree, [ 0, 0, 3 ] ).tag, 'img' );
	assert.equal( T.getAttribute( T.findByPath( tree, [ 0, 0, 2 ] ), 'class' ), null );
} );

test( 'annotate maps every element and leaves source untouched', () => {
	const tree = T.parse( HTML );
	const out = T.annotate( tree );
	const dom = new JSDOM( out ).window.document;
	assert.equal( dom.querySelectorAll( '[data-pbv]' ).length, 7 );
	assert.equal( dom.querySelector( '[data-pbv="2"]' ).tagName, 'H1' );
	assert.equal( out.replace( / data-pbv="\d+"/g, '' ), HTML );
} );

test( 'annotate neutralises inline handlers and javascript urls', () => {
	const tree = T.parse( '<a href="javascript:alert(1)" onclick="x()">Go</a><img src=x onerror=alert(1)>' );
	const out = T.annotate( tree );
	assert.doesNotMatch( out, /onclick|onerror|javascript:/ );
} );

test( 'setText keeps surrounding whitespace and escapes', () => {
	const src = '<p>\n  Old\n</p>';
	const tree = T.parse( src );
	const r = T.patch.setText( tree, tree.nodes[ 0 ], 'A < B & C' );
	assert.equal( r.html, '<p>\n  A &lt; B &amp; C\n</p>' );
} );

test( 'setAttribute adds, replaces and removes with minimal diff', () => {
	const src = '<div class="a" data-x=\'1\'>x</div>';
	let tree = T.parse( src );
	assert.equal( T.patch.setAttribute( tree, tree.nodes[ 0 ], 'id', 'main' ).html, '<div class="a" data-x=\'1\' id="main">x</div>' );
	assert.equal( T.patch.setAttribute( tree, tree.nodes[ 0 ], 'class', 'a b' ).html, '<div class="a b" data-x=\'1\'>x</div>' );
	assert.equal( T.patch.setAttribute( tree, tree.nodes[ 0 ], 'data-x', null ).html, '<div class="a">x</div>' );
	assert.equal( T.patch.setAttribute( tree, tree.nodes[ 0 ], 'onclick', 'x' ), null );
	tree = T.parse( '<img src="a.png" />' );
	assert.equal( T.patch.setAttribute( tree, tree.nodes[ 0 ], 'alt', 'Hi "you"' ).html, '<img src="a.png" alt="Hi &quot;you&quot;" />' );
} );

test( 'renameTag rewrites open and close tags only', () => {
	const tree = T.parse( HTML );
	const p = T.findByPath( tree, [ 0, 0, 1 ] );
	const r = T.patch.renameTag( tree, p, 'h2' );
	assert.match( r.html, /<h2>First<\/h2>/ );
	assert.equal( r.html.length, HTML.length + 2 );
} );

test( 'remove drops a whole line and selects the next sibling', () => {
	const tree = T.parse( HTML );
	const p = T.findByPath( tree, [ 0, 0, 1 ] );
	const r = T.patch.remove( tree, p );
	assert.doesNotMatch( r.html, /First/ );
	assert.match( r.html, /<\/h1>\n    <p>Second/ );
	assert.deepEqual( r.path, [ 0, 0, 1 ] );
} );

test( 'duplicate and move keep indentation', () => {
	let tree = T.parse( HTML );
	let r = T.patch.duplicate( tree, T.findByPath( tree, [ 0, 0, 1 ] ) );
	assert.match( r.html, /<p>First<\/p>\n    <p>First<\/p>\n    <p>Second/ );
	assert.deepEqual( r.path, [ 0, 0, 2 ] );
	tree = T.parse( HTML );
	r = T.patch.move( tree, T.findByPath( tree, [ 0, 0, 2 ] ), -1 );
	assert.match( r.html, /<p>Second &amp; more<\/p>\n    <p>First<\/p>/ );
	assert.deepEqual( r.path, [ 0, 0, 1 ] );
} );

test( 'open wrappers, implicit closes, raw text and PHP', () => {
	const tree = T.parse( '<div class="open"><ul><li>One<li>Two</ul><p>a<div>b</div><script>if (a<b) {}</script><?php echo 1; ?>' );
	const wrapper = tree.nodes[ 0 ];
	assert.equal( wrapper.closeStart, null );
	assert.equal( T.outerRange( wrapper ), null );
	const ul = T.findByPath( tree, [ 0, 0 ] );
	assert.equal( T.elementChildren( ul ).length, 2 );
	assert.equal( T.findByPath( tree, [ 0, 2 ] ).tag, 'div' );
	assert.equal( T.findByPath( tree, [ 0, 3 ] ).tag, 'script' );
	assert.equal( wrapper.containsPhp, true );
	assert.equal( T.canEditText( wrapper ), false );
	assert.match( T.annotate( tree ), /data-pbv-php/ );
} );

test( 'canEditText allows inline formatting only', () => {
	const tree = T.parse( HTML );
	assert.equal( T.canEditText( T.findByPath( tree, [ 0, 0, 0 ] ) ), true );
	assert.equal( T.canEditText( T.findByPath( tree, [ 0, 0 ] ) ), false );
	assert.equal( T.canEditText( T.findByPath( tree, [ 0, 0, 3 ] ) ), false );
} );

test( 'svg self-closing children close', () => {
	const tree = T.parse( '<svg viewBox="0 0 1 1"><path d="M0 0"/><circle r="1" /></svg><p>x</p>' );
	assert.equal( T.findByPath( tree, [ 1 ] ).tag, 'p' );
	assert.equal( T.elementChildren( tree.nodes[ 0 ] ).length, 2 );
} );

test( 'parseCss finds rules with context and declarations', () => {
	const css = `/* top */
.hero { padding: 96px 24px; color: #fff !important }
@media (max-width: 767px) {
  .hero, .x::before { padding: 64px 16px; }
}
@keyframes spin { to { transform: rotate(1turn) } }
.a:hover{background:url("a;b.png")}`;
	const sheet = T.parseCss( css );
	assert.equal( sheet.rules.length, 3 );
	assert.equal( sheet.rules[ 0 ].selector, '.hero' );
	assert.deepEqual( sheet.rules[ 0 ].declarations.map( ( d ) => d.property ), [ 'padding', 'color' ] );
	assert.equal( sheet.rules[ 0 ].declarations[ 1 ].important, true );
	assert.deepEqual( sheet.rules[ 1 ].context, [ '@media (max-width: 767px)' ] );
	assert.equal( sheet.rules[ 2 ].declarations[ 0 ].value, 'url("a;b.png")' );
	const d = sheet.rules[ 0 ].declarations[ 0 ];
	assert.equal( css.slice( d.start, d.end ), 'padding: 96px 24px;' );
} );

test( 'rulesForElement matches through states and pseudo-elements', () => {
	const dom = new JSDOM( '<div class="hero"><a class="a">x</a></div>' ).window.document;
	const sheet = T.parseCss( '.hero{padding:1px}.x,.hero .a::before{color:red}.a:hover{color:blue}.nope{}' );
	const hits = T.rulesForElement( sheet, dom.querySelector( '.a' ) );
	assert.deepEqual( hits.map( ( h ) => h.selector ), [ '.hero .a::before', '.a:hover' ] );
} );

test( 'setDeclarations edits, adds and removes in place', () => {
	const css = `.a {
  color: red;
  padding: 4px;
}
@media (max-width: 767px) {
  .a { padding: 2px; }
}`;
	let out = T.setDeclarations( css, { selector: '.a' }, { color: 'blue', margin: '0 auto' } );
	assert.equal( out, `.a {
  color: blue;
  padding: 4px;
  margin: 0 auto;
}
@media (max-width: 767px) {
  .a { padding: 2px; }
}` );
	out = T.setDeclarations( css, { selector: '.a' }, { padding: null } );
	assert.match( out, /^\.a \{\n  color: red;\n\}/ );
	out = T.setDeclarations( css, { selector: '.a', context: '@media (max-width:767px)' }, { padding: '0', color: 'red' } );
	assert.match( out, /\.a \{ padding: 0; color: red; \}/ );
	// Removing the only declarations drops the rule and its empty block.
	out = T.setDeclarations( css, { selector: '.a', context: '@media (max-width: 767px)' }, { padding: '' } );
	assert.doesNotMatch( out, /@media/ );
	assert.equal( T.setDeclarations( css, { selector: '.a' }, { color: 'red;}' } ), null );
} );

test( 'setDeclarations creates rules in cascade order', () => {
	const css = '.a{color:red}\n@media (max-width: 1024px){.a{color:green}}\n@media (max-width: 767px){.a{color:blue}}';
	let out = T.setDeclarations( css, { selector: '.b' }, { color: 'red' } );
	assert.ok( out.indexOf( '.b {' ) < out.indexOf( '@media' ) );
	out = T.setDeclarations( css, { selector: '.b', context: '@media (max-width: 767px)' }, { color: 'red' } );
	assert.match( out, /@media \(max-width: 767px\)\{\.a\{color:blue\}\n\t\.b \{\n\t\tcolor: red;\n\t\}\n?\}/ );
	out = T.setDeclarations( css, { selector: '.b', context: '@media (max-width: 900px)' }, { gap: '8px' } );
	assert.ok( out.indexOf( '900px' ) > out.indexOf( '1024px' ) && out.indexOf( '900px' ) < out.indexOf( '767px' ) );
	out = T.setDeclarations( '', { selector: '.c:hover' }, { opacity: '.9' } );
	assert.equal( out, '.c:hover {\n\topacity: .9;\n}\n' );
	assert.deepEqual( T.readDeclarations( T.parseCss( css ), '.a', '@media (max-width:767px)' ), { color: { value: 'blue', important: false } } );
} );

test( 'relocate moves across parents and keeps indentation', () => {
	const tree = T.parse( HTML );
	const h1 = T.findByPath( tree, [ 0, 0, 0 ] );
	const img = T.findByPath( tree, [ 0, 0, 3 ] );
	let r = T.relocate( tree, img, h1, 'before' );
	assert.match( r.html, /hero__in">\n    <img src="a.png" alt="A">\n    <h1/ );
	assert.deepEqual( r.path, [ 0, 0, 0 ] );
	r = T.relocate( tree, h1, T.findByPath( tree, [ 0, 0 ] ), 'after' );
	assert.match( r.html, /<\/div>\n  <h1 class="hero__title">/ );
	assert.deepEqual( r.path, [ 0, 1 ] );
	r = T.relocate( tree, T.findByPath( tree, [ 0, 0, 1 ] ), tree.nodes[ 0 ], 'inside' );
	assert.match( r.html, /<\/div>\n  <p>First<\/p>\n<\/section>/ );
	assert.equal( T.relocate( tree, tree.nodes[ 0 ], h1, 'inside' ), null );
} );

test( 'suggestClass and classCount', () => {
	const tree = T.parse( HTML );
	assert.equal( T.suggestClass( tree, T.findByPath( tree, [ 0, 0, 1 ] ), '' ), 'hero__text' );
	assert.equal( T.suggestClass( tree, T.findByPath( tree, [ 0, 0, 0 ] ), '' ), 'hero__title-2' );
	assert.equal( T.classCount( tree, 'hero' ), 1 );
} );

test( 'insertInside, append and nodeAt', () => {
	let tree = T.parse( HTML );
	const inner = T.findByPath( tree, [ 0, 0 ] );
	let r = T.patch.insertInside( tree, inner, '<p>New</p>' );
	assert.match( r.html, /<img src="a.png" alt="A">\n    <p>New<\/p>\n  <\/div>/ );
	assert.deepEqual( r.path, [ 0, 0, 4 ] );
	assert.equal( T.patch.insertInside( tree, T.findByPath( tree, [ 0, 0, 3 ] ), '<b>x</b>' ), null );
	r = T.patch.append( tree, '<footer>End</footer>' );
	assert.match( r.html, /<\/section>\n<footer>End<\/footer>$/ );
	assert.deepEqual( r.path, [ 1 ] );
	tree = T.parse( HTML );
	assert.equal( T.nodeAt( tree, HTML.indexOf( 'world' ) ).tag, 'em' );
	assert.equal( T.nodeAt( tree, HTML.indexOf( 'Hello' ) ).tag, 'h1' );
	assert.equal( T.nodeAt( tree, 0 ).tag, 'section' );
} );

test( 'setDeclarations keeps or drops !important', () => {
	const css = '.a { color: red !important; }';
	assert.equal( T.setDeclarations( css, { selector: '.a' }, { color: 'blue' } ), '.a { color: blue !important; }' );
	assert.equal( T.setDeclarations( css, { selector: '.a' }, { color: 'blue' }, { exact: true } ), '.a { color: blue; }' );
	assert.equal( T.setDeclarations( '.a::before { }', { selector: '.a::before' }, { content: '""' } ), '.a::before {\n\tcontent: "";\n}' );
} );

test( 'inserted markup is re-indented', () => {
	const tree = T.parse( HTML );
	const r = T.patch.insertAfter( tree, T.findByPath( tree, [ 0, 0, 1 ] ), '<div class="g">\n  <div>One</div>\n</div>' );
	assert.match( r.html, /<p>First<\/p>\n    <div class="g">\n      <div>One<\/div>\n    <\/div>\n    <p>Second/ );
} );
