import { writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, transform } from 'esbuild';

const outfolder = './dist';
const commerceEntry = resolve('./src/commerce.js');
// Keep web-components/src/templates/README.md in sync.
const TEMPLATE_BUNDLES = [
    'dc',
    'catalog',
    'cc',
    'firefly',
    'express',
    'ah',
    'ccd',
    'bc',
    'aup',
];

// Note: minifyIdentifiers can differ between macOS arm64 and Linux x64.
// Always run this build on Linux (ubuntu-latest) before committing dist files.
const defaults = {
    bundle: true,
    format: 'esm',
    minify: !process.argv.includes('no-minify'),
    sourcemap: process.argv.includes('sourcemap'),
    platform: 'browser',
    target: ['es2020'],
    plugins: [minifyCss()],
};

// Read the price-literals.js file content
const priceLiteralsContent = readFileSync('./price-literals.json', 'utf-8');

// commerce.js
const { metafile } = await build({
    ...defaults,
    alias: {
        react: 'test/mocks/react.js',
    },
    entryPoints: ['./src/commerce.js'],
    outfile: `${outfolder}/commerce.js`,
    metafile: true,
    platform: 'browser',
    banner: {
        js: `window.masPriceLiterals = ${priceLiteralsContent}.data;`,
    },
});
writeFileSync(`commerce.json`, JSON.stringify(metafile));

// mas.js
await build({
    ...defaults,
    entryPoints: ['./src/mas.js'],
    outfile: './dist/mas.js',
    banner: {
        js: `window.masPriceLiterals = ${priceLiteralsContent}.data;`,
    },
});

// web components
Promise.all([
    build({
        ...defaults,
        entryPoints: TEMPLATE_BUNDLES.map(
            (name) => `./src/templates/${name}.js`,
        ),
        outdir: `${outfolder}/templates`,
        plugins: [
            minifyCss(),
            rewriteImportsToLibsFolder('../lit-all.min.js'),
            externalCommerce('../commerce.js'),
        ],
    }),
    build({
        ...defaults,
        stdin: { contents: '' },
        inject: ['./src/merch-offer.js', './src/merch-offer-select.js'],
        plugins: [minifyCss(), rewriteImportsToLibsFolder()],
        outfile: `${outfolder}/merch-offer-select.js`,
    }),
    build({
        ...defaults,
        entryPoints: ['./src/merch-card-collection.js'],
        plugins: [minifyCss(), rewriteImportsToLibsFolder()],
        outfile: `${outfolder}/merch-card-collection.js`,
    }),
    build({
        ...defaults,
        entryPoints: ['./src/sidenav/merch-sidenav.js'],
        outfile: `${outfolder}/merch-sidenav.js`,
        plugins: [minifyCss(), rewriteImportsToLibsFolder()],
    }),
    build({
        ...defaults,
        entryPoints: ['./src/mas-field.js'],
        outfile: `${outfolder}/mas-field.js`,
    }),
    buildLitComponent('merch-card', [externalCommerce()]),
    buildLitComponent('merch-card-collection'),
    buildLitComponent('merch-icon'),
    buildLitComponent('merch-quantity-select'),
    buildLitComponent('merch-secure-transaction'),
    buildLitComponent('merch-stock'),
    buildLitComponent('merch-whats-included'),
    buildLitComponent('merch-mnemonic-list'),
    buildLitComponent('mas-mnemonic'),
    buildLitComponent('mas-compare-chart'),
]).catch((error) => {
    console.error(error.message);
    process.exit(1);
});

async function buildLitComponent(name, plugins = []) {
    const { metafile } = await build({
        ...defaults,
        entryPoints: [`./src/${name}.js`],
        external: ['lit'],
        metafile: false,
        outfile: `${outfolder}/${name}.js`,
        plugins: [minifyCss(), rewriteImportsToLibsFolder(), ...plugins],
    });
    if (metafile) {
        writeFileSync(`${outfolder}/${name}.json`, JSON.stringify(metafile));
    }
}

function externalCommerce(commercePath = './commerce.js') {
    return {
        name: 'external-commerce',
        setup(build) {
            build.onResolve({ filter: /commerce\.js$/ }, (args) => {
                if (resolve(args.resolveDir, args.path) === commerceEntry) {
                    return { path: commercePath, external: true };
                }
                return undefined;
            });
        },
    };
}

function rewriteImportsToLibsFolder(litPath = './lit-all.min.js') {
    return {
        name: 'rewrite-imports-to-libs-folder',
        setup(build) {
            build.onResolve({ filter: /^lit(\/.*)?$/ }, () => {
                return {
                    path: litPath,
                    external: true,
                };
            });
        },
    };
}

// *.css.js modules export only CSS strings: bundle them without comments or whitespace.
function minifyCss() {
    return {
        name: 'minify-css',
        setup(build) {
            if (!build.initialOptions.minify) return;
            build.onLoad({ filter: /\.css\.js$/ }, async ({ path }) => {
                const styles = await import(pathToFileURL(path));
                let contents = '';
                for (const [name, css] of Object.entries(styles)) {
                    const { code } = await transform(css, {
                        loader: 'css',
                        minifyWhitespace: true,
                    });
                    contents += `export const ${name} = ${JSON.stringify(code.trim())};\n`;
                }
                return { contents };
            });
        },
    };
}
