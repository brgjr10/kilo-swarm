const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();
  
  // Enable console logging
  page.on('console', msg => console.log('BROWSER:', msg.text()));
  page.on('pageerror', err => console.error('PAGE ERROR:', err.message));
  
  console.log('Opening viewer...');
  await page.goto('http://127.0.0.1:7779/', { waitUntil: 'networkidle', timeout: 30000 });
  
  // Wait for iframe
  await page.waitForSelector('#viewport', { timeout: 10000 });
  
  // Use the viewer's serve functionality via the existing UI
  await page.evaluate(() => {
    const projectInput = document.getElementById('projectInput');
    const btnServe = document.getElementById('btnServe');
    projectInput.value = '/tmp/test-site';
    btnServe.disabled = false;
    btnServe.click();
  });
  
  // Wait for navigation
  await page.waitForTimeout(5000);
  
  // Get the iframe frame
  const frames = page.frames();
  let frameObj = null;
  for (const f of frames) {
    if (f.name() === 'viewport' || f.url().includes('808') || f.url().includes('8083')) {
      frameObj = f;
      break;
    }
  }
  
  if (!frameObj && frames.length > 1) {
    frameObj = frames[frames.length - 1];
  }
  
  console.log('Target frame:', frameObj ? frameObj.url() : 'none');
  
  if (frameObj) {
    // Check iframe size
    const bbox = await page.locator('#viewport').boundingBox();
    console.log('Iframe bbox before overlay:', bbox);
    
    // Inject overlay from within the iframe context using frame.evaluate
    await frameObj.evaluate(() => {
      window.__KILO_SWARM__ = { conductor: 'http://127.0.0.1:7778' };
      const script = document.createElement('script');
      script.src = 'http://127.0.0.1:7778/overlay.js';
      script.defer = true;
      document.head.appendChild(script);
      console.log('Overlay injected from frame context');
    });
    
    // Wait for overlay to initialize and connect
    await page.waitForTimeout(10000);
    
    // Send test events
    await frameObj.evaluate(() => {
      if (window.KiloSwarm && window.KiloSwarm.ingest) {
        window.KiloSwarm.ingest({
          kind: 'hello',
          replay: false,
          agents: [
            { id: 'test-agent-1', label: 'Test Agent 1', color: '#3ddc97' },
            { id: 'test-agent-2', label: 'Test Agent 2', color: '#ff6b6b' }
          ]
        });
        console.log('Sent test hello event');
        
        setTimeout(() => {
          window.KiloSwarm.ingest({
            kind: 'cursor',
            agent: { id: 'test-agent-1' },
            x: 200, y: 200
          });
          window.KiloSwarm.ingest({
            kind: 'cursor',
            agent: { id: 'test-agent-2' },
            x: 400, y: 400
          });
          console.log('Sent test cursor events');
        }, 1000);
        
        // Send more cursor movements
        setTimeout(() => {
          window.KiloSwarm.ingest({
            kind: 'cursor',
            agent: { id: 'test-agent-1' },
            x: 300, y: 300
          });
          window.KiloSwarm.ingest({
            kind: 'cursor',
            agent: { id: 'test-agent-2' },
            x: 500, y: 500
          });
          console.log('Sent more cursor events');
        }, 2000);
      }
    });
    
    // Wait for events to be processed and rendering
    await page.waitForTimeout(5000);
    
    // Check iframe size again
    const bbox2 = await page.locator('#viewport').boundingBox();
    console.log('Iframe bbox after overlay:', bbox2);
    
    // Check host element
    const hostInfo = await frameObj.evaluate(() => {
      const host = document.querySelector('kilo-swarm-overlay');
      if (!host) return { error: 'No host' };
      return {
        offsetWidth: host.offsetWidth,
        offsetHeight: host.offsetHeight,
        style: host.style.cssText
      };
    });
    console.log('Host element:', hostInfo);
    
    // Take screenshot of the full page
    await page.screenshot({ path: '/tmp/viewer-screenshot-full.png', fullPage: true });
    console.log('Full page screenshot saved');
    
    // Take screenshot of just the iframe
    const iframe = page.locator('#viewport');
    await iframe.screenshot({ path: '/tmp/viewer-screenshot-iframe.png' });
    console.log('Iframe screenshot saved');
  }
  
  // Keep browser open for 60 seconds for manual inspection
  await new Promise(r => setTimeout(r, 60000));
  
  await browser.close();
})();
