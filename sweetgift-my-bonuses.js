/* Display-only CRM bonus balance. Protected lookup and UI are owned by the
 * operational backend; this public module contains no service credentials. */
(function () {
  'use strict';
  if (document.getElementById('sg-my-bonuses-loader')) return;
  var script = document.createElement('script');
  script.id = 'sg-my-bonuses-loader';
  script.src = 'https://api.sweetgift.ru/assets/tilda-my-bonuses.v1.js';
  script.async = true;
  document.head.appendChild(script);
})();
