const { handleBodyRender } = require('../lib/body-render')

module.exports = async function handler(req, res) {
  await handleBodyRender(req, res)
}

module.exports.config = {
  maxDuration: 60,
  api: {
    bodyParser: {
      sizeLimit: '6mb'
    }
  }
}
