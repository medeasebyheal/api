import * as r2MigrationService from '../services/r2MigrationService.js';

export const getR2MigrationStatus = async (req, res, next) => {
  try {
    const status = await r2MigrationService.getMigrationStatus();
    res.json(status);
  } catch (err) {
    next(err);
  }
};

export const dryRunR2Migration = async (req, res, next) => {
  try {
    const result = await r2MigrationService.dryRunMigration();
    res.json(result);
  } catch (err) {
    next(err);
  }
};

export const performR2Migration = async (req, res, next) => {
  try {
    const result = await r2MigrationService.performMigration(req.user);
    res.json(result);
  } catch (err) {
    next(err);
  }
};

