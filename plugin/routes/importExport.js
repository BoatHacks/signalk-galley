// Recipe import and export (SPEC 5, 6.1).
const { handle } = require('./http')
const v = require('../validate')
const { HttpError, ValidationError } = require('../errors')
const importers = require('../importers')
const { exportData } = require('../importers/galleyJson')

const MAX_FILE_BYTES = 5 * 1024 * 1024

function readRaw (req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > limit) {
        reject(new HttpError(413, 'file is larger than 5 MB'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

module.exports = function registerImportExportRoutes (router, ctx, opts) {
  const h = fn => handle(fn, ctx.log)
  const fetchImpl = opts && opts.fetch

  router.post('/api/import/url', h(async (req, res) => {
    if (!v.isObject(req.body)) v.fail('body must be an object')
    const url = v.str(req.body, 'url', { required: true, max: 2000 })
    let draft
    try {
      draft = await importers.importUrl(url.trim(), fetchImpl)
    } catch (err) {
      throw new HttpError(422, `import failed: ${err.message}`)
    }
    const repos = ctx.repos()
    const created = importers.saveDrafts(ctx.db(), repos, [draft], 'importedUrl')
    res.status(201).json({ recipes: created })
  }))

  router.post('/api/import/file', h(async (req, res) => {
    // The JSON body parser has already parsed application/json uploads;
    // other content types arrive raw.
    let body = req.body
    if (!body || (typeof body === 'object' && !Array.isArray(body) && !Object.keys(body).length)) {
      body = await readRaw(req, MAX_FILE_BYTES)
      if (!body.length) throw new ValidationError('empty file')
    }
    let detected
    try {
      detected = importers.detect(body)
    } catch (err) {
      throw new HttpError(422, `import failed: ${err.message}`)
    }
    const repos = ctx.repos()
    let created
    if (detected.kind === 'galley') {
      created = importers.saveGalley(ctx.db(), repos, detected.data)
    } else {
      if (!detected.drafts.length) throw new HttpError(422, 'no recipes found in the file')
      created = importers.saveDrafts(ctx.db(), repos, detected.drafts, 'importedFile')
    }
    res.status(201).json({ recipes: created })
  }))

  router.get('/api/export', h((req, res) => {
    const repos = ctx.repos()
    const data = exportData(repos.recipes.list(), repos.ingredients.list())
    res.set('Content-Disposition', 'attachment; filename="signalk-galley-recipes.json"')
    res.json(data)
  }))
}
