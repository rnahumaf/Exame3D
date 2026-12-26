// One memory budget for the active trajectory and return visits. The
// accessory meshes share buffers, as do the colours of consecutive poses.
// Account for each backing store once, until its last sample is evicted.
export function poseCache(limit) {
  const poses=new Map(),starts=new Map(),refs=new Map();
  let used=0,budget=limit;
  const key=(sequence,index)=>sequence+'@'+index;
  const records=index=>index===0?starts:poses;
  function discard(map,k) {
    const record=map.get(k);
    for(const buffer of record.buffers) {
      const count=refs.get(buffer);
      if(count>1)refs.set(buffer,count-1);
      else {
        refs.delete(buffer);
        used-=buffer.byteLength;
      }
    }
    map.delete(k);
  }
  function get(sequence,index) {
    const map=records(index),k=key(sequence,index),record=map.get(k);
    if(!record)return;
    map.delete(k);
    map.set(k,record);
    return record.sample;
  }
  function add(sequence,index,sample) {
    const map=records(index),k=key(sequence,index);
    if(map.has(k))return;
    const buffers=new Set();
    for(const {positions,normals,colors} of sample.parts.values()){
      buffers.add(positions.buffer);
      buffers.add(normals.buffer);
      if(colors)buffers.add(colors.buffer);
    }
    let size=0;
    for(const buffer of buffers)size+=buffer.byteLength;
    if(size>budget)return;
    for(const buffer of buffers) {
      const count=refs.get(buffer)??0;
      if(!count)used+=buffer.byteLength;
      refs.set(buffer,count+1);
    }
    // Keep a limited group of starting poses for navigation. A long
    // sequence must still be able to displace them under memory pressure.
    while(starts.size>=10 && index===0)discard(starts,starts.keys().next().value);
    trim(sequence);
    map.set(k,{sequence,sample,buffers,size});
  }
  function trim(sequence) {
    while(used>budget) {
      const oldest=poses.entries().next().value;
      const first=starts.entries().next().value;
      if(first&&(!oldest||(oldest[1].sequence===sequence&&first[1].sequence!==sequence)))discard(starts,first[0]);
      else discard(poses,oldest[0]);
    }
  }
  function reserve(bytes,sequence) {
    if(!Number.isSafeInteger(bytes)||bytes<0||bytes>limit)return false;
    budget=limit-bytes;
    trim(sequence);
    return true;
  }
  function canPrefetch(sequence,index) {
    if(records(index).has(key(sequence,index)))return false;
    const recent=records(index-1).get(key(sequence,index-1));
    if(!recent)return false;
    return used+recent.size<=budget||poses.values().next().value?.sequence!==sequence;
  }
  return {add,get,canPrefetch,reserve,get bytes(){return used;}};
}
