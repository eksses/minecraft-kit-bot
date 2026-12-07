import dotenv from 'dotenv';

// Preserve the variables supplied by the hosting process before loading the
// project-local .env file. In managed Node hosts, PORT is the HTTP listener
// port; old local .env files used PORT for the Minecraft server instead.
export const runtimeEnvironment = Object.freeze({ ...process.env });

const loaded = dotenv.config();
export const fileEnvironment = Object.freeze(loaded.parsed || {});

// dotenv does not overwrite host-provided variables, so this is the effective
// configuration for ordinary settings. Port-specific code uses the snapshots
// above to distinguish host PORT from the legacy Minecraft PORT setting.
export const environment = Object.freeze({ ...fileEnvironment, ...runtimeEnvironment, ...process.env });
