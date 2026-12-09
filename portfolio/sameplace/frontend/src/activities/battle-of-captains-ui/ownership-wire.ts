/** Decode independent full ownership grids. Legacy array frames remain readable. */
export function decodeOwners(value:unknown,size:number):number[]|null {
  if(!Number.isSafeInteger(size)||size<1||size>128*128)return null;
  if(Array.isArray(value))return value.length===size?value:null;
  if(typeof value!=="string"||value.length>size+3)return null;
  const data=value.slice(3);
  if(value.startsWith("d1:")){
    if(data.length!==size)return null;
    const owners=new Array<number>(size);
    for(let i=0;i<size;i++){
      const code=data.charCodeAt(i);
      if(code<48||code>57)return null;
      owners[i]=code-50;
    }
    return owners;
  }
  if(!value.startsWith("r1:")||!data)return null;
  const owners=new Array<number>(size);
  let offset=0;
  for(const run of data.split(",")){
    const match=/^([0-9]):([1-9][0-9]{0,4})$/.exec(run);
    if(!match||match[0]!==run)return null;
    const count=Number(match[2]);
    if(count>size-offset)return null;
    owners.fill(Number(match[1])-2,offset,offset+count);
    offset+=count;
  }
  return offset===size?owners:null;
}
