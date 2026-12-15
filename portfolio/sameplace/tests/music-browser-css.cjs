// Preserve literal CSS-module names used by the existing browser assertions.
// The actual CSS is served as a separate stylesheet by the Winamp test.
module.exports=function(){return "export default new Proxy({}, {get:(_object,name)=>name});";};
