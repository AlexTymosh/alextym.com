export type SceneEvent={contract_version?:1;activity_id:string;revision:number;ordinal:number;kind:string;payload:Record<string,unknown>};
export type AnimationContext={signal:AbortSignal;anchor:(name:string)=>HTMLElement|null};
export type SceneEffect=(event:SceneEvent,context:AnimationContext)=>void|Promise<void>;

export class SceneAnchors {
  constructor(private readonly root:HTMLElement){}
  find(name:string):HTMLElement|null {
    const nodes=this.root.querySelectorAll<HTMLElement>("[data-scene-anchor]");
    for(let i=0;i<nodes.length;i++)if(nodes[i].dataset.sceneAnchor===name)return nodes[i];
    return null;
  }
}

/** Decorative effects only. Snapshots/commands do not await these promises. */
export class AnimationRuntime {
  private activity:string|null=null;
  private revision=-1;
  private abort=new AbortController();
  private queue=Promise.resolve();
  private effects=new Map<string,SceneEffect>();
  constructor(private readonly anchor:(name:string)=>HTMLElement|null,private readonly reduced=()=>false){}
  register(kind:string,effect:SceneEffect){if(this.effects.has(kind))throw Error("Duplicate scene effect");this.effects.set(kind,effect);}
  reset(activity:string|null,revision=-1){this.abort.abort();this.abort=new AbortController();this.queue=Promise.resolve();this.activity=activity;this.revision=revision;}
  accept(activity:string,revision:number,events:readonly SceneEvent[]){
    if(!Number.isSafeInteger(revision)||revision<0)return;
    if(activity!==this.activity){this.reset(activity,revision);return;} // initial or recovered state is a baseline, not a replay
    if(revision<=this.revision)return;
    if(revision!==this.revision+1||this.reduced()){this.reset(activity,revision);return;}
    this.abort.abort();this.abort=new AbortController();this.queue=Promise.resolve();
    this.revision=revision;
    const signal=this.abort.signal,seen=new Set<number>();
    const ordered=events.filter(e=>e.activity_id===activity&&e.revision===revision&&Number.isSafeInteger(e.ordinal)&&e.ordinal>=0).slice(0,32).sort((a,b)=>a.ordinal-b.ordinal);
    // Cancel stale queued effects rather than replaying an unbounded backlog.
    for(const event of ordered){if(seen.has(event.ordinal))continue;seen.add(event.ordinal);const effect=this.effects.get(event.kind);if(!effect)continue;
      this.queue=this.queue.then(async()=>{if(!signal.aborted)await effect(event,{signal,anchor:this.anchor});}).catch(()=>undefined);
    }
  }
  idle(){return this.queue;}
  dispose(){this.reset(null);this.effects.clear();}
}
