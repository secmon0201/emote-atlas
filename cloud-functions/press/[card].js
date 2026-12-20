// Only this directory is dynamic. All gallery and original PNG URLs stay static.
import handler from '../../web/press/handler.cjs';
import sdk from '../../web/press/sdk.cjs';
export async function onRequest(context) {
  return handler.serve(context, sdk.open);
}
