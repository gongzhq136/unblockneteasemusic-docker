#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rootDir = path.resolve(__dirname, '..');
const providersSrcDir = path.join(rootDir, 'providers');
const upstreamDir = path.join(rootDir, 'upstream');
const upstreamProvidersDir = path.join(upstreamDir, 'src', 'provider');
const constsPath = path.join(upstreamDir, 'src', 'consts.js');

if (!fs.existsSync(constsPath)) {
	console.error(`Upstream consts.js not found at: ${constsPath}`);
	process.exit(1);
}

const customProviders = fs
	.readdirSync(providersSrcDir)
	.filter((file) => file.endsWith('.js'))
	.map((file) => ({
		name: path.basename(file, '.js'),
		src: path.join(providersSrcDir, file),
		dest: path.join(upstreamProvidersDir, file),
	}));

if (!customProviders.length) {
	console.error('No custom providers found in providers/.');
	process.exit(1);
}

for (const provider of customProviders) {
	fs.copyFileSync(provider.src, provider.dest);
	console.log(`Copied provider: ${provider.name} -> ${path.relative(rootDir, provider.dest)}`);
}

let constsContent = fs.readFileSync(constsPath, 'utf8');

// 1. Register custom providers in PROVIDERS (idempotent).
for (const provider of customProviders) {
	const entry = `\t${provider.name}: require('./provider/${provider.name}'),`;
	if (!constsContent.includes(`require('./provider/${provider.name}')`)) {
		const providersRegex = /(const PROVIDERS = \{[\s\S]*?)(\r?\n\};)/;
		if (!providersRegex.test(constsContent)) {
			console.error('Failed to locate PROVIDERS block in upstream/src/consts.js');
			process.exit(1);
		}
		constsContent = constsContent.replace(providersRegex, `$1\n${entry}$2`);
		console.log(`Registered in PROVIDERS: ${provider.name}`);
	}
}

// 2. Prioritize qqext in DEFAULT_SOURCE (idempotent).
const defaultSourceRegex = /const DEFAULT_SOURCE = \[([^\]]*)\];/;
const match = constsContent.match(defaultSourceRegex);
if (!match) {
	console.error('Failed to locate DEFAULT_SOURCE in upstream/src/consts.js');
	process.exit(1);
}

const existingSources = match[1]
	.split(',')
	.map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
	.filter(Boolean);

const preferredPrefix = ['qqext', 'pyncmd'];
const mergedSources = [
	...preferredPrefix,
	...existingSources.filter((s) => !preferredPrefix.includes(s)),
];

constsContent = constsContent.replace(
	defaultSourceRegex,
	`const DEFAULT_SOURCE = [${mergedSources.map((s) => `'${s}'`).join(', ')}];`
);

fs.writeFileSync(constsPath, constsContent, 'utf8');
console.log(`Updated DEFAULT_SOURCE: ${mergedSources.join(', ')}`);

// 3. Zero-dependency self-check: verify JS syntax and registration before docker build.
for (const provider of customProviders) {
	const code = fs.readFileSync(provider.dest, 'utf8');
	new vm.Script(code, { filename: provider.dest });
}

const patchedConsts = fs.readFileSync(constsPath, 'utf8');
new vm.Script(patchedConsts, { filename: constsPath });

for (const provider of customProviders) {
	if (!patchedConsts.includes(`${provider.name}: require('./provider/${provider.name}')`)) {
		console.error(`Self-check failed: ${provider.name} not registered in PROVIDERS`);
		process.exit(1);
	}
}

if (!/const DEFAULT_SOURCE = \['qqext'/.test(patchedConsts)) {
	console.error('Self-check failed: qqext is not first in DEFAULT_SOURCE');
	process.exit(1);
}

console.log('Provider injection self-check passed.');
