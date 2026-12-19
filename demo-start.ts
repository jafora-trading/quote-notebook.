process.env.DEMO_MODE='true';
export {};
process.env.DATA_DIR ||= './data/demo';
await import('./main.js');
