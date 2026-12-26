const { handlePlanAnalysis } = require('../lib/plan-analysis')

module.exports = async function handler(req, res) {
  await handlePlanAnalysis(req, res)
}

module.exports.config = {
  maxDuration: 30,
  api: {
    bodyParser: {
      sizeLimit: '32kb'
    }
  }
}
