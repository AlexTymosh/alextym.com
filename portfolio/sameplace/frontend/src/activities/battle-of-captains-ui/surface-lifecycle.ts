/** Own exactly one optional renderer; failed or late initialization cannot paint. */
export type RenderSurface<Frame>={draw:(frame:Frame)=>void;clear:()=>void;dispose:()=>void};
export class SurfaceLifecycle<Frame>{
  private surface:RenderSurface<Frame>|null=null;
  private closed=false;
  private started=false;
  constructor(private readonly fail:()=>void=()=>{}){}
  start(load:()=>Promise<RenderSurface<Frame>>):Promise<void>{
    if(this.closed||this.started)return Promise.resolve();
    this.started=true;
    return Promise.resolve().then(()=>this.closed?null:load()).then(surface=>{
      if(!surface)return;
      if(this.closed){this.release(surface);return;}
      this.surface=surface;
    }).catch(()=>{if(!this.closed)this.fail();});
  }
  draw(frame:Frame):boolean{
    if(this.closed||!this.surface)return false;
    try{this.surface.draw(frame);return true;}catch{this.drop();this.fail();return false;}
  }
  clear():void{
    if(this.closed||!this.surface)return;
    try{this.surface.clear();}catch{this.drop();this.fail();}
  }
  dispose():void{if(this.closed)return;this.closed=true;this.drop();}
  private drop(){const surface=this.surface;this.surface=null;if(surface)this.release(surface);}
  private release(surface:RenderSurface<Frame>){try{surface.dispose();}catch{/* the renderer owns its DOM teardown */}}
}
