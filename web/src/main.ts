import './styles/index.css'; // First: its @layer statement must lead the bundled CSS, ahead of every component's styles.
import { inject } from '@vercel/analytics';
import { mount } from 'svelte';
import App from './app/App.svelte';
import { createApp } from './app/application.svelte.ts';
import { shellOptions, startApp } from './app/boot.ts';
import { offerReloadAfterDeploy } from './boot/new-deploy.ts';
import { attachAnnouncer } from './lib/ui/announcer.svelte.ts';

inject();

// The live region is in index.html, so it exists before anything can be said.
attachAnnouncer(document.getElementById('announcer')!);

const app = createApp();
offerReloadAfterDeploy(app);
mount(App, { target: document.getElementById('app')!, ...shellOptions(app) });
void startApp(app);
