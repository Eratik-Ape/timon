// Preload before Next and React read NODE_ENV. npm scripts also run in cmd.exe,
// where an inline NODE_ENV assignment would not work.
process.env.NODE_ENV = 'development';
