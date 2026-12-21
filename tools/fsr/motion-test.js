import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const {server,port} = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage(), errors = [];
  page.on('console',m=>{if(m.type()==='error') errors.push(m.text())});
  await page.route('**/motion-fixture',route=>route.fulfill({contentType:'text/html',body:
    '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js","three/tsl":"/vendor/three.tsl.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>'}));
  await page.goto('http://127.0.0.1:'+port+'/motion-fixture');
  const results = await page.evaluate(async () => {
    const T = await import('three'), {WebGPURenderer} = await import('three/webgpu');
    const {WgslWorldRenderer}=await import('/src/webgpu/world/wgsl-mesh.js');
    const {portStandardMaterial}=await import('/src/webgpu/world/standard-wgsl.js');
    const {TemporalInputs}=await import('/src/webgpu/world/temporal-inputs.js');
    const renderer=new WebGPURenderer({reversedDepthBuffer:true});
    await renderer.init();
    renderer.setSize(96,96);
    const target=new T.RenderTarget(96,96,{type:T.HalfFloatType,depthTexture:new T.DepthTexture(96,96,T.FloatType)});
    renderer.setRenderTarget(target);renderer.clear();
    const world=new WgslWorldRenderer(renderer), device=renderer.backend.device;
    const temporal=new TemporalInputs(device), jitter=new T.Vector2();
    const read=device.createBuffer({size:256,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const rows=[];
    for(const mode of ['static','rigid','camera','wind','dynamic','instance','morph','skin']) {
      const scene=new T.Scene(), camera=new T.PerspectiveCamera(60,1,0.1,100);
      camera.position.z=3;
      const material=new T.MeshStandardMaterial(), geometry=new T.PlaneGeometry(2,2);
      const positions=geometry.attributes.position;
      let bone;
      if(mode==='morph'){
        geometry.morphTargetsRelative=true;
        const a=new Float32Array(positions.count*3);
        for(let i=0;i<positions.count;i++)a[i*3]=0.2;
        geometry.morphAttributes.position=[new T.BufferAttribute(a,3)];
      }
      if(mode==='skin'){
        geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(positions.count*4),4));
        const w=new Float32Array(positions.count*4);
        for(let i=0;i<positions.count;i++)w[i*4]=1;
        geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(w,4));
      }
      const mesh=mode==='skin'?new T.SkinnedMesh(geometry,material):mode==='instance'?new T.InstancedMesh(geometry,material,1):new T.Mesh(geometry,material);
      if(mode==='skin'){bone=new T.Bone();mesh.add(bone);mesh.bind(new T.Skeleton([bone]));}
      if(mode==='dynamic') positions.setUsage(T.DynamicDrawUsage);
      if(mode==='instance'){mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);mesh.setMatrixAt(0,new T.Matrix4());}
      scene.add(mesh);portStandardMaterial(material);
      const desc=material.userData.wgslWorld;
      if(mode==='wind') {
        desc.code=desc.code.replace('var transformed = position;', 'var transformed = position + vec3f(frame.time,0,0);');
        if(!desc.code.includes('vec3f(frame.time,0,0)')) throw Error('wind fixture marker');
      }
      for(let f=0;f<2;f++) {
        if(f) {
          if(mode==='rigid')mesh.position.x=0.2;
          if(mode==='camera')camera.position.x=0.2;
          if(mode==='morph')mesh.morphTargetInfluences[0]=1;
          if(mode==='skin')bone.position.x=0.2;
          if(mode==='instance'){mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(0.2,0,0));mesh.instanceMatrix.needsUpdate=true;}
          if(mode==='dynamic'){for(let i=0;i<positions.count;i++)positions.setX(i,positions.getX(i)+0.2);positions.needsUpdate=true;}
        }
        world.time=mode==='wind'?f*0.2:0;
        camera.updateMatrixWorld();scene.updateMatrixWorld(true);
        renderer._updateCamera(camera);camera.updateProjectionMatrix();renderer.clear();
        world.beginFrame(scene,camera);
        jitter.set(f?0.375:-0.125,f?0.2:-0.3);
        camera.projectionMatrix.elements[8]-=2*jitter.x/96;
        camera.projectionMatrix.elements[9]+=2*jitter.y/96;
        temporal.begin(96,96,!!f,jitter);
        world.draw(scene,camera,target,'opaque',{temporal});
      }
      const enc=device.createCommandEncoder();
      enc.copyTextureToBuffer({texture:temporal.images[0],origin:[48,48]},{buffer:read},[1,1]);
      device.queue.submit([enc.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const [x,y]=new Float16Array(read.getMappedRange());
      read.unmap();
      rows.push({mode,x,y,expected:(mode==='static'?0:mode==='camera'?1:-1)*0.2/(6*Math.tan(Math.PI/6))});
      material.dispose();geometry.dispose();
    }
    // A Three-only blended quad leaves depth untouched. Its visible color
    // must mark the center while the uncovered corner keeps a clear mask.
    const { renderWithStableCulling } = await import('/src/webgpu/world/foreground.js');
    const overlayScene = new T.Scene();
    const overlayCamera = new T.PerspectiveCamera(60, 1, 0.1, 100);
    overlayCamera.position.z = 3;
    overlayCamera.updateMatrixWorld();
    renderer._updateCamera(overlayCamera);
    overlayScene.add(new T.Mesh(new T.PlaneGeometry(2, 2), new T.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false,
    })));
    renderer.setClearColor(0, 1);
    renderer.clear();
    renderer.autoClear = false;
    // A view with only three.js objects must flush the deferred MRT clear.
    temporal.begin(96, 96, false, jitter, false, true);
    renderWithStableCulling(renderer, overlayScene, overlayCamera, overlayCamera.projectionMatrix.clone(),
      temporal, world.gpuTexture(target.texture));
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({texture: temporal.images[1], origin: [48,48]}, {buffer: read}, [1,1]);
    encoder.copyTextureToBuffer({texture: temporal.images[2], origin: [48,48]}, {buffer: read, offset: 4}, [1,1]);
    encoder.copyTextureToBuffer({texture: temporal.images[2], origin: [0,0]}, {buffer: read, offset: 8}, [1,1]);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(read.getMappedRange());
    const overlay = [mapped[0], mapped[4], mapped[8]];
    read.unmap();
    temporal.dispose();read.destroy();target.dispose();renderer.dispose();
    return { rows, overlay };
  });
  console.table(results.rows);
  console.log('Three overlay reactive, composition and uncovered corner', results.overlay);
  assert.deepEqual(errors,[]);
  for(const row of results.rows)assert.ok(Math.abs(row.x-row.expected)<0.00015&&Math.abs(row.y)<0.00015,row.mode);
  assert.ok(results.overlay[0] > 200 && results.overlay[1] > 200 && results.overlay[2] === 0);
} finally {await browser.close();server.close();}
