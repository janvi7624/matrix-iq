'use strict';
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS, shared with sequelize-cli and plain Node scripts */

// The shared database's models (every organization without a dedicated
// database, and the control plane). The model list itself lives in
// ../modelBundle.js — see the note there on why it uses static requires.
const Sequelize = require('sequelize');
const config = require('../config/config.js')[process.env.NODE_ENV || 'development'];
const { createModelBundle } = require('../modelBundle.js');

let sequelize;
if (config.use_env_variable) {
  sequelize = new Sequelize(process.env[config.use_env_variable], config);
} else if (config.url) {
  sequelize = new Sequelize(config.url, config);
} else {
  sequelize = new Sequelize(config.database, config.username, config.password, config);
}

module.exports = createModelBundle(sequelize, Sequelize);
