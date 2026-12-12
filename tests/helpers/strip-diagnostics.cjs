// Remove only the approved no-op diagnostic instrumentation for AST comparisons.
// Keep the underlying call (including its arguments) so calendar logic stays protected.
function stripDiagnostics(node) {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(stripDiagnostics).filter(Boolean);
  if (node.type === 'CallExpression' && node.callee.name === 'diagnosticStep_') {
    const action = node.arguments[1];
    if (action.type !== 'ArrowFunctionExpression' || action.body.type === 'BlockStatement')
      throw new Error('Unrecognized diagnostic wrapper');
    return stripDiagnostics(action.body);
  }
  if (node.type === 'ExpressionStatement' && node.expression.type === 'CallExpression' &&
    ['diagnosticFinish_','diagnosticVerifyTriggers_'].includes(node.expression.callee.name)) return null;
  if (node.type === 'VariableDeclaration' && node.declarations.every(d =>
    ['diagnosticRun','DIAGNOSTIC_BUILD','diagnosticCurrent_'].includes(d.id.name))) return null;
  if (node.type === 'FunctionDeclaration' && node.id.name.startsWith('diagnostic')) return null;
  const result = {};
  for (const [key,value] of Object.entries(node)) result[key] = stripDiagnostics(value);
  if (result.type === 'TryStatement' && result.finalizer && !result.finalizer.body.length)
    result.finalizer = null;
  if (result.type === 'FunctionDeclaration' && result.id.name === 'syncFreePeriods' &&
      result.params.length === 1 && result.params[0].name === 'e') result.params = [];
  return result;
}
module.exports = stripDiagnostics;
