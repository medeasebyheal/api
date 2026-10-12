module.exports = {
  encodingExists: function() { return true; },
  decode: function(buf) {
    if (typeof buf === 'string') return buf;
    return buf ? buf.toString() : '';
  },
  encode: function(str) {
    return Buffer.from(str || '');
  },
  getCodec: function() { return {}; },
  getEncoder: function() { return { write: function(s){ return Buffer.from(s); }, end: function(){ return Buffer.alloc(0); } }; },
  getDecoder: function() { return { write: function(b){ return b.toString(); }, end: function(){ return ''; } }; },
};
