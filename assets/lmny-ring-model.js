/* Interactive design study. Stone optics use a normalized, faceted brilliant
   with a shape-specific outline. Dimensions are illustrative. */
// New alloys have one purchasable variant each. Keep its actual ID and
// price for every supported numerical size. Checkout records Ring size.
window.lmnySettingSizes = p => {
 if (!p.setting || !p.variants?.some(v => v.options[0] === 'Made to order')) return;
 const sizes = [...new Set(p.variants.map(v => v.options[0]).filter(x => Number(x)>0))];
 if (p.options?.[0]) p.options[0].values = sizes;
 p.variants = p.variants.flatMap(v => v.options[0] === 'Made to order'
   ? sizes.map(size => ({...v, options:[size,v.options[1]], madeToSize:true}))
   : [v]);
};
window.ringModel=canvas=>{
 const ctx=canvas.getContext('2d'),{PI:pi,sin,cos,sqrt,hypot,max,min,abs}=Math,turn=2*pi;
 if(!ctx)return null;
 const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 const unit=a=>{let l=hypot(...a)||1;return a.map(v=>v/l)};
 const cross=([x,y,z],[a,b,c])=>[y*c-z*b,z*a-x*c,x*b-y*a];
 const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
 const sat=x=>max(0,min(1,x)),smooth=x=>{x=sat(x);return x*x*(3-2*x)};
 let yaw=.47,pitch=.75,zoom=1,mesh=[],metal,frame,drag,idle,center,span,radius,crownY;
 // Clip each facet against the remaining half spaces. Reuse this hull
 // for ray intersections inside the gem, including total internal reflection.
 function brilliant(step){
  const planes=[[0,1,0,.294]];
  function ring(n,deg,phase,r,y){
   let b=deg*pi/180;
   for(let i=0;i<n;i++){
    let t=turn*(i+phase)/n;
    planes.push([sin(abs(b))*cos(t),Math.sign(b)*cos(b),sin(abs(b))*sin(t),r*sin(abs(b))+y*Math.sign(b)*cos(b)])
   }
  }
  if(step===2){
   ring(8,32,.5,1,0);ring(16,36,0,.969,0);ring(16,45,.5,.99,0);
   ring(8,-37.6,0,1,-.112);ring(16,-41,.5,1,-.051);ring(16,-47,0,.997,-.025);
  }else if(step){
   for(const [d,r,y] of [[19,.66,.294],[33,.82,.239],[51,.945,.158],[-51,1,-.045],[-42,.76,-.341],[-35,.4,-.665]])ring(8,d,0,r,y)
  }else{
   ring(8,34.6,0,1,0);ring(8,21.7,.5,.53,.294);ring(16,41,.5,.992,0);
   ring(8,-40.8,0,1,-.045);ring(16,-42.06,.5,.981,-.045)
  }
  ring(32,90,.5,.995,0);
  const faces=[];
  for(let n of planes){
   let u=unit(cross(n,abs(n[1])>.8?[1,0,0]:[0,1,0])),v=cross(n,u);
   let poly=[[2,2],[-2,2],[-2,-2],[2,-2]].map(([a,b])=>u.map((x,i)=>x*a+v[i]*b+n[i]*n[3]));
   for(let p of planes){
    if(p===n)continue;
    let next=[];
    for(let i=0;i<poly.length;i++){
     let a=poly[i],b=poly[(i+1)%poly.length],s=dot(a,p)-p[3],t=dot(b,p)-p[3];
     if(s<=0)next.push(a);
     if((s>0)!==(t>0))next.push(mix(a,b,s/(s-t)))
    }
    poly=next;if(!poly.length)break
   }
   if(poly.length>=3)faces.push({n,poly})
  }
  return {faces,planes:new Float64Array(planes.flat())}
 }
 const cuts=[brilliant(false),brilliant(true),brilliant(2)];
 function tube(fn,r,n=60,k=16){
  let last,u;
  for(let i=0;i<=n;i++){
   let t=i/n,a=fn(t),d=unit(sub(fn(min(1,t+.0001)),fn(max(0,t-.0001))));
   if(!u)u=abs(d[2])<.85?[0,0,1]:[0,1,0];
   let v=unit(cross(d,u));u=cross(v,d);
   let row=[],rad=typeof r==='function'?r(t):r;
   for(let j=0;j<k;j++){
    let b=turn*j/k,h=u.map((x,i)=>x*cos(b)+v[i]*sin(b));
    row.push({p:a.map((x,l)=>x+rad*h[l]),h})
   }
   if(last)for(let j=0;j<k;j++){
    let h=(j+1)%k;mesh.push({verts:[row[j],last[j],last[h],row[h]]})
   }
   last=row
  }
 }
 function bead(p,r){
  tube(t=>[p[0],p[1]-r*cos(t*pi),p[2]],t=>r*sin(t*pi),8,12)
 }
 function stone(x,y,z,r,shape='Round',tilt=0,small=false){
  const elongated=/Elongated|Oval|Emerald|Radiant|Pear|Marquise/.test(shape);
  const w=r*(elongated?.825:1),h=r*(elongated?1.21:1),c=cos(tilt),s=sin(tilt);
  const cut=cuts[/Emerald|Asscher/.test(shape)?1:/Radiant|Cushion|Princess/.test(shape)?2:0];
  function pos([a,b,d]){
   let X=a,Z=d,g=hypot(a,d)||1;
   if(/Emerald|Radiant|Asscher|Princess/.test(shape)){
    let f=g/(max(abs(a),abs(d),(abs(a)+abs(d))/(shape==='Princess'?2:1.72))||1);X*=f;Z*=f
   }
   if(/Cushion/.test(shape)){let f=g/(Math.pow(a**4+d**4,.25)||1);X*=f;Z*=f}
   if(shape==='Half Moon')X=(a+Math.sign(x)*abs(a)*.96)*.49;
   if(shape==='Pear')X*=1+.34*d/g;
   if(shape==='Marquise')X*=1-.54*(d/g)**2;
   if(shape==='Heart'){X=a**3/(g*g);let t=Math.atan2(a,d);Z=-g*(13*cos(t)-5*cos(2*t)-2*cos(3*t)-cos(4*t)+2)/16}
   return [x+X*w*c+b*r*s,y+b*r*c-X*w*s,z+Z*h]
  }
  for(let {n,poly} of cut.faces)mesh.push({verts:poly.map(q=>({p:pos(q),h:q})),gem:{n,s,c,small,planes:cut.planes}});
  return (t,m,l)=>pos([m*cos(t),l,m*sin(t)])
 }
 // Comfort-fit interior, softly domed upper surface, and rounded edge transitions.
 function band(side){
  const n=160,k=48;
  function at(t,b){
   const top=max(0,cos(t)),x=cos(b),z=sin(b),shoulder=top**7;
   const bias=side?.63:1;
   let radial=(x>0?.96:.86)*bias*(1-.08*shoulder);
   let wide=(side?.57:1.055)*(1-.16*shoulder);
   let rho=9.34+radial*(x+.38*x*z*z*(1-.55*x));
   return [rho*sin(t),rho*cos(t),wide*z*(1+.235*x*x-.075*x)+side*1.3*top**3]
  }
  let prev;
  for(let i=0;i<=n;i++){
   let t=turn*i/n,row=[];
   for(let j=0;j<k;j++){
    let b=turn*j/k,p=at(t,b),a=sub(at(t+.0005,b),at(t-.0005,b)),d=sub(at(t,b+.0005),at(t,b-.0005));
    row.push({p,h:unit(cross(d,a))})
   }
   if(prev)for(let j=0;j<k;j++){
    let l=(j+1)%k;mesh.push({verts:[row[j],row[l],prev[l],prev[j]]})
   }
   prev=row
  }
 }
 // Tapered claw with a continuous rounded tip, curved over the girdle.
 function claw(A,B,C,D,petal=false){
  const path=t=>mix(mix(mix(A,B,t),mix(B,C,t),t),mix(mix(B,C,t),mix(C,D,t),t),t);
  const tail=path(1),dir=unit(sub(tail,path(.999)));
  function at(t){
   if(t<=1)return path(t);
   return tail.map((x,i)=>x+(petal?.105:.22)*dir[i]*sin((t-1)*pi*2))
  }
  let last,up;
  for(let i=0;i<=44;i++){
   let t=i/36,p=at(t),v=unit(sub(at(t+.0001),at(t-.0001)));
   if(!up)up=[0,0,1];
   let U=unit(cross(v,up));up=cross(U,v);
   let row=[],q=max(0,(t-1)*pi*2.25),rad=(petal?.242-.156*smooth((t-.16)/.84):.425-.075*min(1,t)-.117*smooth((t-.74)/.26))*cos(q);
   for(let j=0;j<20;j++){
    let angle=turn*j/20,h=up.map((x,i)=>x*cos(angle)+U[i]*sin(angle)),slope=.08*sat(t)+.33*smooth((t-.74)/.2);
    let normal=unit(h.map((x,i)=>x*cos(q)+v[i]*(sin(q)+slope*cos(q))));
    row.push({p:p.map((x,l)=>x+rad*h[l]),h:normal})
   }
   if(last)for(let j=0;j<20;j++){
    let l=(j+1)%20;mesh.push({verts:[row[j],row[l],last[l],last[j]]})
   }
   last=row
  }
 }
 let mixed=false;
 function build(setting,ct,alloy,waiting=false){
  stopTurn();
  mixed=/two.tone|yellow.*platinum/i.test(alloy);
  mesh=[];
  const rich=/18K/i.test(alloy);
  metal=mixed?[1,.745,.39]:/^platinum$/i.test(alloy)?[.819,.855,.884]:
   /yellow/i.test(alloy)?(rich?[1,.719,.332]:[1,.785,.448]):
   /rose/i.test(alloy)?(rich?[1,.743,.57]:[1,.718,.585]):
   rich?[.959,.961,.954]:[.94,.953,.97];
  let name=setting.title.toLowerCase(),r=3.23*Math.cbrt(ct),y=10.1+r*.91;
  radius=r;crownY=y;center=(y+r*.294-10.3)/2;span=max(30,y+r*.294+15.5);
  const split=/split/.test(name),pave=/pav|diamond.shank|diamond band|accent|eternity/.test(name);
  for(let side of split?[-1,1]:[0]){
   band(side)
  }
  if(pave)for(let sign of [-1,1])for(let j=0;j<10;j++){
   let a=sign*(.34+j*.146);
   stone(10.29*sin(a),10.29*cos(a),0,.69,'Round',a,true);
   for(let k of [-1,1])bead([10.31*sin(a+.073),10.31*cos(a+.073),k*.47],.145)
  }
  const shape=/elongated cushion/.test(name)?'Elongated Cushion':setting.shape;
  if(/heart and marquise/.test(name)){
   // Paired baskets meet at the center of the shank.
   for(const k of [-1,1]){
    const size=k<0?r:r*.79,x=k*(r*.88+.28);
    const gem=stone(x,y-.4,0,size,k<0?'Heart':'Marquise',k*.14);
    tube(t=>gem(turn*t,.88,-.22),.22,64,10);
    for(let n=0;n<4;n++){
     let a=(n+.5)*pi/2,A=gem(a,.25,-.9);A[1]=9.2;
     claw(A,gem(a,1.16,-.54),gem(a,1.18,.04),gem(a,.88,.11),true);
    }
   }
   if(waiting)update();else redraw();
   return
  }
  let pt=stone(0,y,0,r,shape);
  const hidden=/hidden/.test(name)||setting.handle==='round-four-prong-pave-engagement-ring-setting-in-white-gold-0-40-ct';
  const halo=hidden||/halo/.test(name),rim=halo&&!hidden?1.15:.87;
  if(/three|3.stone|side stone|five.stone|5.stone/.test(name))for(let k of [-1,1]){
   const five=/five.stone|5.stone/.test(name);
   for(let j=0;j<(five?2:1);j++){
    const moon=/half.moon/.test(name);
    const rad=five?2.87:moon?2.3:1.68;
    const reach=five?12.25:11.18;
    const clearance=(/Oval|Pear|Emerald/.test(shape)?.825:1)*r+(moon?.12:rad*.78);
    const angle=k*(Math.asin(min(.73,clearance/reach))+j*.49);
    const x=reach*sin(angle),cy=reach*cos(angle);
    const side=stone(x,cy,0,rad,moon?'Half Moon':'Round',angle);
    if(five)tube(t=>mix([x*.77,cy*.77,0],[x,cy,0],t),.54,8,10);
    tube(t=>side(turn*t,.91,-.13),.19,40,10);
    for(let l=0;l<4;l++){
     let a=(l+.5)*turn/4,tip=side(a,.93,.1);
     tube(t=>mix([x*.85,cy*.85,0],tip,t),.17,6,8);
     bead(tip,.17)
    }
   }
  }
  // The supplier gallery for RG7551 shows open petals and eight pointed tips.
  if(setting.handle==='setting-for-9209736626247-rg7551'){
   for(let j=0;j<8;j++){
    const a=turn*j/8;
    let tip=pt(a,1.004,-.015);
    for(let side of [-1,1]){
     let A=pt(a+side*pi/8,.18,-.985),B=pt(a+side*pi/8,1.02,-.65),C=pt(a+side*.17,1.035,-.19);
     A[1]=9.32;
     tube(t=>mix(mix(mix(A,B,t),mix(B,C,t),t),mix(mix(B,C,t),mix(C,tip,t),t),t),t=>.19+.05*cos(t*pi),24,12)
    }
    claw(pt(a,.996,-.109),pt(a,1.075,.035),pt(a,.973,.114),pt(a,.875,.136),true)
   }
   tube(t=>pt(turn*t,.21,-.941),.28,60,12);
   if(waiting)update();else redraw();
   return
  }
  tube(t=>pt(turn*t,rim,-.245),.33,96,14);
  if(halo)for(let j=0;j<24;j++)stone(...pt(j*pi/12,rim,-.19),.48,'Round',0,true);
  if(/bezel/.test(name)){
   for(let j=0;j<6;j++)tube(t=>pt(turn*t,1.01-j*.066,.018-j*.077),.25,80,10);
   for(let k=0;k<6;k++){
    let a=(k+.5)*turn/6,A=pt(a,.19,-.97),D=pt(a,.7,-.38);A[1]=9.24;
    tube(t=>mix(A,D,t),.34,8,10)
   }
  }
  else{
   let prongs=/six|6.prong/.test(name)?6:4;
   for(let k=0;k<prongs;k++){
    let a=(k+.5)*turn/prongs;
    let A=pt(a,.20,-.96),B=pt(a,1.16,-.53),C=pt(a,1.185,.045),D=pt(a,.898,.119);
    A[1]=9.24;
    claw(A,B,C,D)
   }
  }
  if(waiting)update();else redraw()
 }
 function render(fast){
  // Limit full resolution on small screens and release extra buffers after each turn.
  const displayed=min(canvas.clientWidth||800,canvas.clientHeight||800);
  let width=fast?320:Math.round(min(1200,max(640,displayed*min(1.95,max(1.6,window.devicePixelRatio||1.65)))));
  if(canvas.width!==width)canvas.width=canvas.height=width;
  let scale=width/span*zoom,sy=sin(yaw),cy=cos(yaw),sp=sin(pitch),cp=cos(pitch);
  const image=ctx.createImageData(width,width),pixels=image.data;
  let depth=new Float32Array(width*width);depth.fill(-100);
  function project({p:[x,y,z],h}){
   let d=z*cy-x*sy,q=scale/(1-((y-center)*sp+d*cp)/112);
   return [width/2+(x*cy+z*sy)*q,width/2-((y-center)*cp-d*sp)*q,y*sp+d*cp,...h]
  }
  // Studio sweep, key and bounce cards, narrow flags, and a camera aperture.
  function booth(x,y,z){
   let horiz=y+.285*x-.11*z;
   let wall=.64+.16*y+.09*z-.09*x;
   let floor=.855+.09*x-.18*z;
   let L=wall+(floor-wall)*smooth((.11-horiz)*4);
   let flag=z-.21*x+.12*y;
   L-=.54*smooth((.255-abs(flag+.125))/.155)*(.84+.125*x);
   L-=.29*smooth((.06-abs(flag-.215))/.04);
   L-=.6*smooth((.244-abs(horiz-.087))/.182)*smooth((z+.93)*2);
   L+=.75*smooth((.36-abs(.893*x+.42*y+.08*z+.38))/.275);
   L+=.55*smooth((.108-abs(.895*x+.42*y+.08*z-.078))/.076);
   L+=.65*smooth((.25-abs(.67*y-.355*x-.24))/.227)*smooth((x+.3)*3);
   L+=.36*smooth((.14-abs(z+.59+.165*y))/.06);
   L-=.58*smooth((z-.937)/.04);
   return max(.068,L)
  }
  function shine(index,x,y,z,dep){
   let l=1/sqrt(x*x+y*y+z*z);x*=l;y*=l;z*=l;
   let nx=x*cy+z*sy,d=z*cy-x*sy,ny=y*cp-d*sp,nz=y*sp+d*cp;
   // Reconstruct the visible point and reflection direction in ring coordinates.
   let i=index>>2,inv=(1-(dep-center*sp)/112)/scale,U=(i%width-width/2)*inv,V=(width/2-(i/width|0))*inv+center*cp;
   let D=dep*cp-V*sp,px=U*cy-D*sy,py=V*cp+dep*sp,pz=U*sy+D*cy;
   let rough=fast?0:.0016*sin(px*9+py*13+pz*21)+.002*sin(px*4.8-py*8+pz*5);
   let X=2*nx*nz+rough,Y=2*ny*nz-rough*.6,Z=2*nz*nz-1;
   let a=X*cy-(Z*cp-Y*sp)*sy,b=Y*cp+Z*sp,c=X*sy+(Z*cp-Y*sp)*cy;
   let f=booth(X,Y,Z),shadow=1,bounce=0,stone=0;
   if(!fast){
    // The inside of the shank reflects the opposite inner wall.
    let v=px*a+py*b,t=-2*v/(a*a+b*b+.00001);
    if(t>2&&py<10){
     let oz=pz+c*t,hit=smooth((1.18-abs(oz))/.45);
     if(hit>0){
      let ox=px+a*t,oy=py+b*t,q=1/sqrt(ox*ox+oy*oy+.0001),hx=ox*q,hy=oy*q;
      let u=2*(hx*a+hy*b),aa=a-u*hx,bb=b-u*hy,dd=c*cy-aa*sy;
      let light=.14+.73*booth(aa*cy+c*sy,bb*cp-dd*sp,bb*sp+dd*cp);
      f+=(light-f)*hit;bounce=hit
     }
    }
    // Occlusion and bounce near the setting and beneath the center stone.
    let dx=px,dy=py-crownY,dz=pz,along=-(a*dx+b*dy+c*dz);
    let dist=sqrt(dx*dx+dy*dy+dz*dz);
    if(along>0&&py>4){
     let miss=sqrt(max(0,dist*dist-along*along));
     stone=smooth((radius*1.04-miss)/(.12*radius))*smooth(along);
     let glint=.68+.19*sin(13*X+17*Y)*cos(6*Z)+.09*sin(28*X+12*Z);
     f+=(glint-f)*stone
    }
    shadow*=1-.36*smooth((radius+3.1-dist)/3.6)*sat((y+.7)*.74+max(0,-x*px-z*pz)*.4);
    shadow*=1-.29*smooth((1.3-abs(py-10.05))/.95)*smooth((2.2-abs(px))/.96);
    shadow*=1-.23*smooth((-9.55-py)/.8);
    shadow*=1-.14*smooth((9.3-sqrt(px*px+py*py))/.8);
   }
   let fres=(1-abs(nz))**4;
   let white=smooth((f-.79)/.93)*.88+fres*.31;
   let grain=fast?0:(((Math.imul(i^i>>>7,1597334677)>>>16)/65535)-.5)*.018;
   let strength=shadow*(.977+.035*ny)*(1-.23*smooth((-9.12-py)*.91)*sat(-y));
   for(let j=0;j<3;j++){
    let gold=mixed&&py>10?[.87,.89,.92][j]:metal[j],saturation=gold*(1-bounce*(1-gold)*.56);
    let natural=saturation*(.959*f+.035)+(1-saturation)*white*min(1,f*1.08);
    if(natural>.83)natural=.83+.228*(natural-.83)/(natural-.83+.19);
    pixels[index+j]=255*(strength*natural+grain)
   }
   pixels[index+3]=255
  }
  // Finite-area studio lights and black flags seen through the stone.
  // Exit position makes the reflection vary across each virtual facet.
  function lights(x,y,z) {
    let a=.85*x+.52*y, b=.85*y-.52*x;
    let key=smooth((.39-abs(b-.36))/.18)*smooth((.85-abs(a+.25))/.26);
    let fill=smooth((.26-abs(a-.73))/.16);
    let strip=smooth((.085-abs(y-.2*x+.52))/.064);
    let flag=smooth((.15-abs(a+.57))/.095);
    let card=smooth((.19-abs(b+.24))/.13);
    let camera=smooth((z-.902-.032*x+.016*y)/.077);
    let t=.697+.13*y+.075*x+.08*z+.47*key+.35*fill+.55*strip;
    t*=1-.78*flag;t*=1-.79*card;t*=1-.959*camera;
    t+=.44*smooth((.015-abs(z-.951+.014*x))/.012);
    t*=1-.52*smooth((.055-abs(x+.27*y-.1))/.035);
    t+=.74*smooth((.022-abs(x-.35*y-.016))/.014)*smooth((z-.51)*7);
    t*=1-.62*smooth((.085-abs(x-.25*y+.11))/.065)*smooth((.85-z)*7);
    t+=.37*smooth((.068-abs(z+.34*y+.1))/.049);
    t+=.21*smooth((.046-abs(b+.25))/.036);
    return max(.012,t);
  }
  function gemPixel(index,x,y,z,g){
   let {planes:P,s,c}=g,dx=g.dx,dy=g.dy,dz=g.dz,light=0,warm=0,tint=0;
   let energy=1,front=g.glint,edge=0;
   for(let bounce=0;bounce<(fast?3:9);bounce++){
    let t=1e6,second=1e6,face=-1,facing=0;
    for(let k=0;k<P.length;k+=4){
     let den=P[k]*dx+P[k+1]*dy+P[k+2]*dz;
     if(den<1e-7)continue;
     let dist=P[k+3]-P[k]*x-P[k+1]*y-P[k+2]*z;
     if(dist>.0000001&&dist<second*den){
      if(dist<t*den){second=t;t=dist/den;face=k;facing=den}
      else second=dist/den
     }
    }
    if(face<0)break;
    if(!fast)edge=max(edge,sat(1-(second-t)*410)*energy);
    x+=dx*t;y+=dy*t;z+=dz*t;
    let nx=P[face],ny=P[face+1],nz=P[face+2],eta=2.417,k=1-eta*eta*(1-facing*facing);
    if(k>0){
     let m=sqrt(k)-eta*facing;
     let a=eta*dx+m*nx,b=eta*dy+m*ny,w=eta*dz+m*nz;
     let u=c*a+s*b,v=c*b-s*a,D=w*cy-u*sy,X=u*cy+w*sy,Y=v*cp-D*sp,Z=v*sp+D*cp;
     let U=c*x+s*y,V=c*y-s*x,Dp=z*cy-U*sy;
     let sx=X+.23*(U*cy+z*sy),syy=Y+.23*(V*cp-Dp*sp),sz=Z+.23*(V*sp+Dp*cp);
     let q=1/sqrt(sx*sx+syy*syy+sz*sz);
     sx*=q;syy*=q;sz*=q;
     let intensity=lights(sx,syy,sz);
     // Subtle fire along hard edges near grazing refraction.
     if(!fast&&k<.48){
      let d=.009/(sqrt(k)+.23);
      tint+=energy*(lights(sx+d*nx,syy+d*nz,sz+d*ny)-intensity)*.295
     }
     let loss=energy*(.851-.56*(1-sqrt(k))**4);
     light+=loss*intensity;
     if(v<-.12)warm+=loss*smooth((-v-.12)*3)*.35;
     energy-=loss;
     if(fast||energy<.168||g.small)break
    }
    dx-=2*nx*facing;dy-=2*ny*facing;dz-=2*nz*facing;
   }
   let f=light+energy*(.43+.24*abs(dy));
   f=.913*f+.108*front+.03+(.22-.21*f)*edge;
   if(f>.88)f=.88+.201*(f-.88)/(f-.88+.158);
   pixels[index]=255*(f*(.968+warm*(metal[0]-.82))+tint);
   pixels[index+1]=255*(f*(.988+warm*(metal[1]-.82))+.003);
   pixels[index+2]=255*(f*(1.01+warm*(metal[2]-.82))+.016-tint*.74);
   pixels[index+3]=255
  }
  function triangle(A,B,C,gem){
   let x0=max(0,Math.ceil(min(A[0],B[0],C[0]))),x1=min(width-1,Math.floor(max(A[0],B[0],C[0])));
   let y0=max(0,Math.ceil(min(A[1],B[1],C[1]))),y1=min(width-1,Math.floor(max(A[1],B[1],C[1])));
   let bx=B[0]-A[0],by=B[1]-A[1],cx=C[0]-A[0],cy=C[1]-A[1],area=bx*cy-by*cx;
   if(abs(area)<1e-7)return;
   let du=cy/area,dv=-by/area;
   for(let y=y0;y<=y1;y++){
    let u=((x0-A[0])*cy-(y-A[1])*cx)/area,v=((y-A[1])*bx-(x0-A[0])*by)/area;
    for(let x=x0;x<=x1;x++,u+=du,v+=dv){
     let w=1-u-v;if(u<-.00001||v<-.00001||w<-.00001)continue;
     let i=y*width+x,z=A[2]*w+B[2]*u+C[2]*v;
     if(z<=depth[i])continue;
     depth[i]=z;
     let l=A[3]*w+B[3]*u+C[3]*v,m=A[4]*w+B[4]*u+C[4]*v,n=A[5]*w+B[5]*u+C[5]*v;
     if(gem&&fast&&gem.small){
      let value=gem.flash;pixels[i*4]=value;pixels[i*4+1]=value+4;pixels[i*4+2]=value+10;pixels[i*4+3]=255
     }else if(gem)gemPixel(i*4,l,m,n,gem);
     else shine(i*4,l,m,n,z)
    }
   }
  }
  for(let {verts,gem:g} of mesh){
   if(g){
    let {s,c,n}=g,x=-sy*cp*c-sp*s,y=-sy*cp*s+sp*c,z=cy*cp,cosI=n[0]*x+n[1]*y+n[2]*z;
    if(cosI<=0)continue;
    let e=1/2.417,k=e*cosI-sqrt(1-e*e*(1-cosI*cosI));
    g.dx=-x*e+k*n[0];g.dy=-y*e+k*n[1];g.dz=-z*e+k*n[2];
    let rx=n[0]*c+n[1]*s,ry=n[1]*c-n[0]*s,d=n[2]*cy-rx*sy;
    if(fast&&g.small)g.flash=213+73*sin(17*rx+9*d+7*ry);
    g.glint=(.86+3.4*(1-cosI)**5)*lights(2*(rx*cy+n[2]*sy)*cosI,2*(ry*cp-d*sp)*cosI,2*cosI*cosI-1)
   }
   let p=verts.map(project);
   for(let i=2;i<p.length;i++)triangle(p[0],p[i-1],p[i],g)
  }
  if(!fast){
   // Two radii of blur in premultiplied alpha, blended by lens distance.
   // Keep the crown and the closest shoulder in focus.
   const sharp=new Uint8ClampedArray(pixels),scratch=new Uint8ClampedArray(pixels.length);
   const row=width*4,focus=(crownY-center)*sp;
   let factor=width/1200;
   function pass(input,out,axis,other,r){
    const den=1/(2*r+1);
    for(let u=0;u<width;u++){
     let R=0,G=0,B=0,A=0,p=u*other;
     for(let i=-r;i<width;i++,p+=axis){
      if(i+r<width){
       const k=p+2*r*axis;
       R+=input[k];G+=input[k+1];B+=input[k+2];A+=input[k+3]
      }
      if(i>r){
       const k=p-axis;
       R-=input[k];G-=input[k+1];B-=input[k+2];A-=input[k+3]
      }
      if(i<0)continue;
      let k=p+r*axis;
      out[k]=R*den;out[k+1]=G*den;out[k+2]=B*den;out[k+3]=A*den
     }
    }
   }
   for(let i=0;i<pixels.length;i+=4)if(!pixels[i+3])pixels[i]=pixels[i+1]=pixels[i+2]=0;
   pass(pixels,scratch,4,row,1);pass(scratch,pixels,row,4,1);
   const mild=new Uint8ClampedArray(pixels);
   let blur=max(2,Math.round(3*factor*zoom));
   pass(pixels,scratch,4,row,blur);pass(scratch,pixels,row,4,blur);
   for(let j=0;j<depth.length;j++){
    let i=j*4;if(!pixels[i+3]&&!sharp[i+3])continue;
    let h=depth[j];
    if(h===-100){
     h=max(depth[j+1]||-100,depth[j-1]||-100,depth[j+width]||-100,depth[j-width]||-100);
     if(h===-100)h=max(depth[j+blur]||-100,depth[j-blur]||-100,depth[j+blur*width]||-100,depth[j-blur*width]||-100)
    }
    let df=smooth((abs(h-center*sp-focus)-3.8)/11);
    let w=.04+.69*df,mid=.40-.18*df,fine=1-mid-w;
    let alpha=sharp[i+3]*fine+mild[i+3]*mid+pixels[i+3]*w;
    if(alpha<3){pixels[i+3]=0;continue}
    let grain=(((Math.imul(j^(j>>>6),1013904223)>>>16)/65535)-.5)*2.7;
    for(let l=0;l<3;l++)pixels[i+l]=(sharp[i+l]*fine+mild[i+l]*mid+pixels[i+l]*w)*255/alpha+grain;
    pixels[i+3]=alpha
   }
  }
  ctx.putImageData(image,0,0);
  // Diffuse shadow on the sweep. Ground contact follows the bottom arc.
  if(cp>0&&sp>-.1){
   ctx.save();ctx.globalCompositeOperation='destination-over';
   const floor=-10.3,falloff=smooth((sp+.1)*7),elevation=max(.05,sp);
   function shadow(x,y,w,h,angle,opacity,color='68,45,27'){
    ctx.save();ctx.translate(width*.5+x*scale,width*.5+y*scale);
    ctx.rotate(angle);ctx.scale(w*scale,h*scale);
    let g=ctx.createRadialGradient(0,0,0,0,0,1);
    g.addColorStop(0,'rgba('+color+','+opacity*falloff+')');
    g.addColorStop(.42,'rgba('+color+','+opacity*falloff*.50+')');
    g.addColorStop(1,'rgba('+color+',0)');
    ctx.fillStyle=g;ctx.fillRect(-1,-1,2,2);ctx.restore()
   }
   let a=Math.atan2(-sy*elevation,cy),y=(center-floor)*cp/(1+(center-floor)*sp/112);
   const reach=max(.05,elevation);
   shadow(-.25,y+.40*reach,3.45,.76*reach+.04,a,.35);
   shadow(-.22,y+.69*reach,2.65,.33*reach+.05,a,.29);
   shadow(-.46,y+1.12*reach,3.8,.95*reach+.02,a,.13,'138,106,72');
   shadow(0,y,2.5,.52*elevation+.06,a,.39);
   shadow(.17,y-.08,4.7,1.48*elevation+.13,a,.23);
   shadow(.67,y-.32,7.7,3.65*elevation+.19,a*.76,.14);
   shadow(1.75,y-1.3*elevation,12.4,6.5*elevation+.24,a*.52,.093);
   shadow(4.1,y-3.7*elevation,14.5,8.1*elevation+.21,a*.4,.05);
   ctx.restore()
  }

 }
 function redraw(){
  clearTimeout(idle);cancelAnimationFrame(frame);render(false)
 }
 function update(){
  cancelAnimationFrame(frame);clearTimeout(idle);
  frame=requestAnimationFrame(()=>render(true));idle=setTimeout(redraw,125)
 }
 // A user-initiated revolution. Limit angular steps even on slow devices.
 let tour,notify;
 function stopTurn(){
  if(!tour)return;
  cancelAnimationFrame(tour.frame);
  tour=null;
  notify?.(false);
 }
 function toggleTurn(status){
  if(tour){stopTurn();redraw();return}
  drag=null;clearTimeout(idle);cancelAnimationFrame(frame);
  notify=status;
  tour={start:yaw,angle:0,last:performance.now()};
  notify(true);
  function step(now){
   if(!tour)return;
   tour.angle+=min(turn/32,max(0,now-tour.last)*turn/6000);
   tour.last=now;
   if(tour.angle>=turn){
    yaw=tour.start;stopTurn();redraw();return
   }
   yaw=tour.start+tour.angle;
   render(true);
   tour.frame=requestAnimationFrame(step)
  }
  tour.frame=requestAnimationFrame(step)
 }
 function nudge(delta){stopTurn();yaw+=delta;update()}
 canvas.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0)return;
  stopTurn();canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,yaw,pitch,e.pointerId]
 };
 canvas.onpointermove=e=>{
  if(!drag||drag[4]!==e.pointerId)return;
  yaw=drag[2]+(e.clientX-drag[0])*turn/max(180,canvas.clientWidth*.82);
  pitch=drag[3]+(e.clientY-drag[1])*.012;update()
 };
 canvas.onlostpointercapture=e=>{if(drag?.[4]===e.pointerId){drag=null;update()}};
 canvas.onkeydown=e=>{
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
   e.preventDefault();nudge((e.key==='ArrowRight'?1:-1)*pi/12)
  }
 };
 return {build,toggleTurn,stopTurn,view(k){
  stopTurn();
  if(k==='zoom')zoom=zoom===1?1.34:1;
  else{[yaw,pitch]=({Top:[0,pi/2],Side:[0,0],Angle:[.47,.75]})[k];zoom=1}
  redraw()
 }}
}
