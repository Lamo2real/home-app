// CloudFront Function (viewer request, cloudfront-js-2.0) on the default behaviour.
// Extensionless paths outside /api are client-side routes of the SPA: serve /index.html.
// /api/* never reaches this function (its own ordered behaviour in site.tf takes it first); a bare /api
// does, and is passed through rather than given the SPA.
// /settings?hue=linked keeps its query string; only the URI changes.
function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri === '/api') {
    return request;
  }
  var last = uri.substring(uri.lastIndexOf('/') + 1);
  if (last.indexOf('.') === -1) {
    request.uri = '/index.html';
  }
  return request;
}
