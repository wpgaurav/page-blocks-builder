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
	assert.ok( out.indexOf( '.b{color:red}' ) !== -1 && out.indexOf( '.b{' ) < out.indexOf( '@media' ) );
	// A one-line, tight stylesheet gets one-line, tight rules.
	out = T.setDeclarations( css, { selector: '.b', context: '@media (max-width: 767px)' }, { color: 'red' } );
	assert.match( out, /@media \(max-width: 767px\)\{\.a\{color:blue\}\.b\{color:red\}\}$/ );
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

// ---- Audit 2026-12-20 fixes ------------------------------------------

function canvasDom( html ) {
	const dom = new JSDOM( '<div id="host"></div>' );
	const host = dom.window.document.getElementById( 'host' );
	host.innerHTML = T.annotate( T.parse( html ) );
	return host;
}

// Every attribute on the canvas that could run script or navigate.
function liveHazards( host ) {
	const found = [];
	host.querySelectorAll( '*' ).forEach( ( el ) => {
		for ( const attr of Array.from( el.attributes ) ) {
			const name = attr.name.toLowerCase();
			const compact = attr.value.replace( /[\u0000-\u0020]/g, '' ).toLowerCase();
			if ( /^on/.test( name ) || name === 'srcdoc' || /(^|[;,])javascript:/.test( compact ) ) found.push( el.tagName + ' ' + name );
			if ( ( el.tagName === 'OBJECT' && name === 'data' ) || ( el.tagName === 'EMBED' && name === 'src' ) || ( el.tagName === 'BASE' && name === 'href' ) ) found.push( el.tagName + ' ' + name );
		}
	} );
	return found;
}

test( 'annotate: slash-separated attributes are neutralised', () => {
	const host = canvasDom( '<img/onerror=alert(1) src=x><svg/onload=alert(2)><p/class="a"/onclick=x()>t</p>' );
	assert.deepEqual( liveHazards( host ), [] );
	assert.ok( host.querySelector( 'img[data-pbv]' ) );
	assert.ok( host.querySelector( 'p.a[data-pbv]' ) );
} );

test( 'annotate: script URLs hidden with entities, tabs and newlines', () => {
	const cases = [
		'<a href="javascript&colon;alert(1)">a</a>',
		'<a href="jav&#x09;ascript:alert(1)">a</a>',
		'<a href="&#106avascript:alert(1)">a</a>',
		'<a href="&#x6A;avascript&#58;alert(1)">a</a>',
		'<a href="jav&Tab;ascript:alert(1)">a</a>',
		'<a href="java\nscript:alert(1)">a</a>',
		'<a href=" \u0001javascript:alert(1)">a</a>',
		'<a href="JaVaScRiPt:alert(1)">a</a>',
		'<form><button formaction="javascript:alert(1)">b</button></form>',
		'<svg><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>',
		'<math href="javascript:alert(1)"><mi>x</mi></math>'
	];
	cases.forEach( ( html ) => assert.deepEqual( liveHazards( canvasDom( html ) ), [], html ) );
} );

test( 'annotate: srcdoc, plugin sources, base href and SVG animation', () => {
	const html = '<iframe srcdoc="<script>alert(1)</script>"></iframe>' +
		'<object data="https://x.test/a.swf"></object><embed src="x.swf"><base href="https://x.test/">' +
		'<svg><a><animate attributeName="href" values="0;javascript:alert(1)"/><set attributeName="href" to="javascript:alert(2)"/>' +
		'<animateTransform from="javascript:alert(3)"/><set attributeName="onclick" to="alert(4)"/><text>x</text></a></svg>' +
		'<meta http-equiv="refresh" content="0;url=https://x.test">';
	const host = canvasDom( html );
	assert.deepEqual( liveHazards( host ), [] );
	assert.equal( host.querySelector( 'meta' ).hasAttribute( 'http-equiv' ), false );
	assert.equal( host.querySelector( 'set' ).hasAttribute( 'attributename' ) && /^on/i.test( host.querySelector( 'set:last-of-type' ).getAttribute( 'attributename' ) || '' ), false );
} );

test( 'annotate: comment and raw-text endings match the browser', () => {
	const cases = [
		'<!--><img src=x onerror=alert(1)>-->',
		'<!---><img src=x onerror=alert(1)>-->',
		'<!-- --!><img src=x onerror=alert(1)> -->',
		'<script></script foo><img src=x onerror=alert(1)>',
		'<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
		'<iframe><p title="</iframe><img src=x onerror=alert(1)>"></iframe>',
		'<xmp><p title="</xmp><img src=x onerror=alert(1)>"></xmp>',
		'<noembed><p title="</noembed><img src=x onerror=alert(1)>"></noembed>',
		'<svg><style><img src=x onerror=alert(1)></style></svg>',
		'<div class=a\'b onclick=alert(1)>x</div>'
	];
	cases.forEach( ( html ) => assert.deepEqual( liveHazards( canvasDom( html ) ), [], html ) );
} );

test( 'annotate: PHP in an open tag no longer protects handlers', () => {
	const cases = [
		'<div class="<?php echo $c; ?>" onclick="alert(1)">x</div>',
		'<img src=x <?php echo 1 ?> onerror=alert(1)>',
		'<div a="<?php ?>" b=\'<img src=x onerror=alert(1)>\'>x</div>',
		'<a href="<?php echo $u ?>" onmouseover="x()">x</a>',
		'</div <?php ?> title="<img src=x onerror=alert(1)>">'
	];
	cases.forEach( ( html ) => {
		const host = canvasDom( html );
		assert.deepEqual( liveHazards( host ), [], html );
		assert.equal( host.querySelectorAll( 'img' ).length, html.indexOf( '<img src=x <?php' ) === 0 ? 1 : 0, html );
	} );
	// The source is untouched and PHP outside tags still shows as a marker.
	const src = '<p class="<?php echo 1 ?>">a</p><?php echo 2; ?>';
	const out = T.annotate( T.parse( src ) );
	assert.match( out, /<p class="pbv-php">a<\/p><span class="pbv-php" data-pbv-php>PHP<\/span>/ );
} );

test( 'annotate: data-pbv stays out of raw text', () => {
	const src = '<noscript><img src="a.png"></noscript><iframe><p>x</p></iframe><xmp><b>x</b></xmp><p>ok</p>';
	const tree = T.parse( src );
	assert.deepEqual( tree.nodes.map( ( n ) => n.tag ), [ 'noscript', 'iframe', 'xmp', 'p' ] );
	const out = T.annotate( tree );
	assert.equal( out.replace( / data-pbv="\d+"/g, '' ), src );
	assert.equal( ( out.match( /data-pbv=/g ) || [] ).length, 4 );
	assert.equal( T.canEditText( tree.nodes[ 0 ] ), false );
	assert.equal( T.patch.insertInside( tree, tree.nodes[ 1 ], '<b>x</b>' ), null );
} );

test( 'matchableSelector keeps focus-visible and focus-within rules', () => {
	const dom = new JSDOM( '<div class="card"><button class="btn">x</button></div>' ).window.document;
	const sheet = T.parseCss( '.btn:focus-visible{outline:1px}.card:focus-within{color:red}.btn::first-line{color:blue}.btn:focus{x:y}.btn::-webkit-scrollbar{width:0}' );
	assert.deepEqual( T.rulesForElement( sheet, dom.querySelector( '.btn' ) ).map( ( h ) => h.selector ), [ '.btn:focus-visible', '.btn::first-line', '.btn:focus', '.btn::-webkit-scrollbar' ] );
	assert.deepEqual( T.rulesForElement( sheet, dom.querySelector( '.card' ) ).map( ( h ) => h.selector ), [ '.card:focus-within' ] );
} );

test( 'setDeclarations rejects unbalanced values and selectors', () => {
	const css = '.a { color: red; }';
	[ 'calc(1px', 'calc(1px))', '"open', "'x", 'red\\', 'url("a)' ].forEach( ( value ) => {
		assert.equal( T.setDeclarations( css, { selector: '.a' }, { width: value } ), null, value );
	} );
	assert.equal( T.setDeclarations( css, { selector: '.a[href="x"' }, { color: 'red' } ), null );
	assert.equal( T.setDeclarations( css, { selector: '.a', context: '@media (x' }, { color: 'red' } ), null );
	assert.equal( T.setDeclarations( css, { selector: '.a', context: 'p' }, { color: 'red' } ), null );
	assert.equal( T.setDeclarations( css, { selector: '.a' }, { content: '"\\201C"', width: 'calc((1px + 2px) * 2)' } ), '.a { color: red; content: "\\201C"; width: calc((1px + 2px) * 2); }' );
} );

test( 'new breakpoint rules land after the last base rule', () => {
	const css = '@media (max-width: 767px) {\n  .x { color: red; }\n}\n.a {\n  color: blue;\n}\n';
	const out = T.setDeclarations( css, { selector: '.a', context: '@media (max-width: 767px)' }, { color: 'green' } );
	assert.ok( out.lastIndexOf( '@media' ) > out.indexOf( '.a {' ), out );
	assert.match( out, /\.x \{ color: red; \}\n\}\n\.a \{\n  color: blue;\n\}\n@media \(max-width: 767px\) \{\n  \.a \{\n    color: green;\n  \}\n\}\n$/ );
	// The existing block is still used when it already follows the base rule.
	const after = '.a {\n  color: blue;\n}\n@media (max-width: 767px) {\n  .x {\n    color: red;\n  }\n}\n';
	const out2 = T.setDeclarations( after, { selector: '.a', context: '@media (max-width: 767px)' }, { color: 'green' } );
	assert.equal( ( out2.match( /@media/g ) || [] ).length, 1 );
	assert.match( out2, /\.x \{\n    color: red;\n  \}\n  \.a \{\n    color: green;\n  \}\n\}/ );
	// Wider-first order is kept after the base rule.
	const order = '@media (max-width: 1024px) {\n  .x { a: b; }\n}\n.a { color: blue; }\n@media (max-width: 1024px) {\n  .y { a: b; }\n}\n@media (max-width: 600px) {\n  .y { a: b; }\n}\n';
	const out3 = T.setDeclarations( order, { selector: '.a', context: '@media (max-width: 900px)' }, { color: 'green' } );
	assert.ok( out3.indexOf( '900px' ) > out3.indexOf( '.a { color: blue; }' ) && out3.indexOf( '900px' ) < out3.indexOf( '600px' ), out3 );
} );

test( 'nested contexts are written whole and reused', () => {
	const ctx = [ '@supports (display: grid)', '@media (max-width: 767px)' ];
	let out = T.setDeclarations( '.a { color: red; }\n', { selector: '.a', context: ctx }, { gap: '4px' } );
	assert.match( out, /@supports \(display: grid\) \{\s*@media \(max-width: 767px\) \{\s*\.a \{ gap: 4px; \}\s*\}\s*\}/ );
	assert.deepEqual( T.readDeclarations( T.parseCss( out ), '.a', ctx ), { gap: { value: '4px', important: false } } );
	// A second edit changes the same rule instead of adding another block.
	out = T.setDeclarations( out, { selector: '.a', context: ctx }, { gap: '8px' } );
	assert.equal( ( out.match( /@supports/g ) || [] ).length, 1 );
	assert.equal( ( out.match( /@media/g ) || [] ).length, 1 );
	assert.match( out, /gap: 8px/ );
	// An existing outer block is reused.
	const outer = '@supports (display: grid) {\n  .b { color: red; }\n}\n';
	out = T.setDeclarations( outer, { selector: '.a', context: ctx }, { gap: '4px' } );
	assert.equal( ( out.match( /@supports/g ) || [] ).length, 1 );
	assert.deepEqual( T.parseCss( out ).rules.map( ( r ) => r.context.length ), [ 1, 2 ] );
} );

test( 'dropping emptied rules keeps authored empty rules', () => {
	const css = '.keep-me {}\n.a { color: red; }\n@media (max-width: 767px) {\n  .other {}\n  .a { color: blue; }\n}\n@media (max-width: 600px) {\n}\n';
	let out = T.setDeclarations( css, { selector: '.a' }, { color: null } );
	assert.equal( out, '.keep-me {}\n@media (max-width: 767px) {\n  .other {}\n  .a { color: blue; }\n}\n@media (max-width: 600px) {\n}\n' );
	out = T.setDeclarations( css, { selector: '.a', context: '@media (max-width: 767px)' }, { color: '' } );
	assert.match( out, /@media \(max-width: 767px\) \{\n  \.other \{\}\n\}/ );
	assert.match( out, /@media \(max-width: 600px\)/ );
} );

test( 'appending after a trailing comment keeps declarations apart', () => {
	assert.equal( T.setDeclarations( '.a { color: red /* brand */ }', { selector: '.a' }, { margin: '0' } ), '.a { color: red /* brand */; margin: 0 }' );
	assert.equal( T.parseCss( '.a { color: red /* brand */ }' ).rules[ 0 ].declarations[ 0 ].value, 'red' );
	assert.equal( T.setDeclarations( '.a {\n  color: red /* brand */\n}', { selector: '.a' }, { margin: '0' } ), '.a {\n  color: red /* brand */;\n  margin: 0;\n}' );
} );

test( 'readDeclarations follows !important', () => {
	const sheet = T.parseCss( '.a { color: red !important; color: blue; }\n.a { color: green; margin: 0; }\n.a { margin: 1px !important; }' );
	assert.deepEqual( T.readDeclarations( sheet, '.a' ), { color: { value: 'red', important: true }, margin: { value: '1px', important: true } } );
} );

test( 'renameTag refuses implied closes and special targets', () => {
	let tree = T.parse( '<ul><li>a<li>b</ul>' );
	const li = T.findByPath( tree, [ 0, 0 ] );
	assert.equal( T.patch.renameTag( tree, li, 'div' ), null );
	assert.equal( T.patch.renameTag( tree, li, 'li' ).html, '<ul><li>a<li>b</ul>' );
	tree = T.parse( '<dl><dt>a<dd>b</dl><p>x<div>y</div><div class="open">' );
	assert.equal( T.patch.renameTag( tree, T.findByPath( tree, [ 0, 0 ] ), 'dd' ).html, '<dl><dd>a<dd>b</dl><p>x<div>y</div><div class="open">' );
	assert.equal( T.patch.renameTag( tree, T.findByPath( tree, [ 1 ] ), 'span' ), null );
	assert.equal( T.patch.renameTag( tree, T.findByPath( tree, [ 3 ] ), 'section' ), null );
	tree = T.parse( '<div>x</div>' );
	[ 'plaintext', 'xmp', 'iframe', 'noscript', 'template', 'script', 'style', 'textarea', 'title', 'noembed', 'noframes', 'svg', 'math' ].forEach( ( tag ) => {
		assert.equal( T.patch.renameTag( tree, tree.nodes[ 0 ], tag ), null, tag );
	} );
	assert.equal( T.patch.renameTag( tree, tree.nodes[ 0 ], 'section' ).html, '<section>x</section>' );
	tree = T.parse( '<svg><circle r="1"/></svg>' );
	assert.equal( T.patch.renameTag( tree, T.findByPath( tree, [ 0, 0 ] ), 'rect' ).html, '<svg><rect r="1"/></svg>' );
} );

test( 'append resolves its path and avoids open comments and raw text', () => {
	let tree = T.parse( '<div class="open"><p>x</p>' );
	let r = T.patch.append( tree, '<footer>End</footer>' );
	assert.equal( T.findByPath( T.parse( r.html ), r.path ).tag, 'footer' );
	assert.deepEqual( r.path, [ 0, 1 ] );
	tree = T.parse( '<p>a</p>\n<!-- note' );
	r = T.patch.append( tree, '<footer>End</footer>' );
	assert.equal( r.html, '<p>a</p>\n<footer>End</footer>\n<!-- note' );
	assert.equal( T.findByPath( T.parse( r.html ), r.path ).tag, 'footer' );
	tree = T.parse( '<p>a</p><script>var a = 1;' );
	r = T.patch.append( tree, '<footer>End</footer>' );
	assert.equal( r.html, '<p>a</p>\n<footer>End</footer>\n<script>var a = 1;' );
	assert.deepEqual( r.path, [ 1 ] );
	tree = T.parse( '<p>a</p><?php if ( $x ) :' );
	r = T.patch.append( tree, '<footer>End</footer>' );
	assert.equal( r.html, '<p>a</p>\n<footer>End</footer>\n<?php if ( $x ) :' );
	r = T.patch.append( T.parse( '' ), '<b>x</b>' );
	assert.deepEqual( r, { html: '<b>x</b>', path: [ 0 ] } );
} );

test( 'parser follows the browser for unquoted values and p scope', () => {
	let tree = T.parse( '<div class=a\'b data-x=1"2 title=a=b`c>x</div><p>y</p>' );
	assert.equal( tree.nodes.length, 2 );
	assert.equal( T.getAttribute( tree.nodes[ 0 ], 'class' ), "a'b" );
	assert.equal( T.getAttribute( tree.nodes[ 0 ], 'data-x' ), '1"2' );
	assert.equal( T.getAttribute( tree.nodes[ 0 ], 'title' ), 'a=b`c' );
	assert.equal( tree.nodes[ 0 ].closeEnd, tree.html.indexOf( '<p>' ) );
	const html = '<p><span>a<div>b</div></p>';
	tree = T.parse( html );
	const doc = new JSDOM( '<body>' + html + '</body>' ).window.document;
	assert.equal( doc.body.children.length, 3 );
	assert.deepEqual( T.elementChildren( tree.root ).map( ( n ) => n.tag ), [ 'p', 'div' ] );
	assert.equal( T.findByPath( tree, [ 0, 0 ] ).tag, 'span' );
	// A button between the p and the div is a scope boundary.
	tree = T.parse( '<p><button>a<div>b</div></button></p>' );
	assert.equal( T.findByPath( tree, [ 0, 0, 0 ] ).tag, 'div' );
	tree = T.parse( '<button><p>a<div>b</div></button>' );
	assert.equal( T.findByPath( tree, [ 0, 1 ] ).tag, 'div' );
	tree = T.parse( '<ul><li><span>a<li>b</ul>' );
	assert.equal( T.elementChildren( T.findByPath( tree, [ 0 ] ) ).length, 2 );
	tree = T.parse( '<svg><path/><p>x</p>' );
	assert.deepEqual( T.elementChildren( tree.root ).map( ( n ) => n.tag ), [ 'svg', 'p' ] );
	tree = T.parse( '<svg/><p>x</p>' );
	assert.deepEqual( T.elementChildren( tree.root ).map( ( n ) => n.tag ), [ 'svg', 'p' ] );
	tree = T.parse( '<a href=x/>y</a>' );
	assert.equal( T.getAttribute( tree.nodes[ 0 ], 'href' ), 'x/' );
	assert.equal( tree.nodes[ 0 ].selfClosing, false );
} );

test( 'move and relocate refuse to cross PHP', () => {
	const src = '<div>\n  <p>a</p>\n  <?php if ( $x ) : ?>\n  <p>b</p>\n  <?php endif; ?>\n  <p>c</p>\n</div>';
	let tree = T.parse( src );
	const a = T.findByPath( tree, [ 0, 0 ] );
	const b = T.findByPath( tree, [ 0, 1 ] );
	const c = T.findByPath( tree, [ 0, 2 ] );
	assert.equal( T.patch.move( tree, a, 1 ), null );
	assert.equal( T.patch.move( tree, b, 1 ), null );
	assert.equal( T.relocate( tree, a, c, 'after' ), null );
	assert.equal( T.relocate( tree, c, b, 'before' ), null );
	tree = T.parse( '<div><p>a</p><p>b</p></div><?php echo 1; ?>' );
	assert.ok( T.patch.move( tree, T.findByPath( tree, [ 0, 0 ] ), 1 ) );
	assert.ok( T.patch.insertAfter( tree, T.findByPath( tree, [ 0, 0 ] ), '<i>x</i>' ) );
	assert.ok( T.patch.insertInside( tree, T.findByPath( tree, [ 0 ] ), '<i>x</i>' ) );
} );

test( 'CSS nesting: nested rules are rules, not declarations', () => {
	const css = '.a {\n  color: red;\n  p:first-child { margin: 0; }\n  &:hover { color: blue; }\n  & + & { gap: 1px; }\n  @media (max-width: 767px) { color: green; }\n}\n.b, .c { & > span { x: y; } }';
	const sheet = T.parseCss( css );
	assert.deepEqual( sheet.rules[ 0 ].declarations.map( ( d ) => d.property ), [ 'color' ] );
	assert.deepEqual( sheet.rules.map( ( r ) => r.selector ), [ '.a', '.a p:first-child', '.a:hover', '.a + .a', '.a', '.b, .c', ':is(.b, .c) > span' ] );
	assert.deepEqual( sheet.rules[ 4 ].context, [ '@media (max-width: 767px)' ] );
	assert.deepEqual( T.readDeclarations( sheet, '.a' ), { color: { value: 'red', important: false } } );
	assert.deepEqual( T.readDeclarations( sheet, '.a:hover' ), { color: { value: 'blue', important: false } } );
	let out = T.setDeclarations( css, { selector: '.a' }, { padding: '4px' } );
	assert.match( out, /^\.a \{\n  color: red;\n  padding: 4px;\n  p:first-child/ );
	out = T.setDeclarations( css, { selector: '.a:hover' }, { color: 'navy' } );
	assert.match( out, /&:hover \{ color: navy; \}/ );
	out = T.setDeclarations( '.a{&:hover{color:blue}}', { selector: '.a' }, { margin: '0' } );
	assert.equal( out, '.a{margin:0;&:hover{color:blue}}' );
	assert.deepEqual( T.readDeclarations( T.parseCss( out ), '.a' ), { margin: { value: '0', important: false } } );
	const dom = new JSDOM( '<div class="a"><p>x</p></div>' ).window.document;
	assert.ok( T.rulesForElement( sheet, dom.querySelector( 'p' ) ).some( ( h ) => h.selector === '.a p:first-child' ) );
} );

test( 'new rules follow the stylesheet formatting', () => {
	// One-line with spaces.
	let out = T.setDeclarations( '.a { color: red; }\n.b { margin: 0; padding: 1px; }\n', { selector: '.c' }, { color: 'blue', gap: '2px' } );
	assert.equal( out, '.a { color: red; }\n.b { margin: 0; padding: 1px; }\n.c { color: blue; gap: 2px; }\n' );
	// One-line, tight.
	out = T.setDeclarations( '.a{color:red}.b{margin:0;padding:1px}', { selector: '.c' }, { color: 'blue', gap: '2px' } );
	assert.equal( out, '.a{color:red}.b{margin:0;padding:1px}\n.c{color:blue;gap:2px}\n' );
	// Additions to an existing tight rule stay tight.
	assert.equal( T.setDeclarations( '.a{color:red}', { selector: '.a' }, { margin: '0' } ), '.a{color:red;margin:0}' );
	assert.equal( T.setDeclarations( '.a{color:red}', { selector: '.a' }, { color: 'blue' } ), '.a{color:blue}' );
	// One-line rules get one-line rules inside a new @media block.
	out = T.setDeclarations( '.a { color: red; }\n', { selector: '.a', context: '@media (max-width: 767px)' }, { color: 'blue' } );
	assert.equal( out, '.a { color: red; }\n@media (max-width: 767px) {\n\t.a { color: blue; }\n}\n' );
	// One-line @media blocks get a one-line block.
	out = T.setDeclarations( '.a { color: red; }\n@media (max-width: 1024px) { .x { a: b; } }\n', { selector: '.a', context: '@media (max-width: 767px)' }, { color: 'blue' } );
	assert.match( out, /\n@media \(max-width: 767px\) \{ \.a \{ color: blue; \} \}\n$/ );
	// Multi-line keeps the detected indent and colon spacing.
	out = T.setDeclarations( '.a {\n    color:red;\n}\n', { selector: '.b' }, { margin: '0' } );
	assert.equal( out, '.a {\n    color:red;\n}\n.b {\n    margin:0;\n}\n' );
	// Empty CSS keeps the multi-line default.
	assert.equal( T.setDeclarations( '', { selector: '.c' }, { opacity: '.9', gap: '1px' } ), '.c {\n\topacity: .9;\n\tgap: 1px;\n}\n' );
	assert.equal( T.setDeclarations( '', { selector: '.c', context: '@media (max-width: 767px)' }, { gap: '1px' } ), '@media (max-width: 767px) {\n\t.c {\n\t\tgap: 1px;\n\t}\n}\n' );
} );
