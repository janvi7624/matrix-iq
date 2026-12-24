module.exports = (sequelize, DataTypes) => {
  const Product = sequelize.define('Product', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true, allowNull: false },
    categoryId: { type: DataTypes.UUID },
    name: { type: DataTypes.STRING },
    sku: { type: DataTypes.STRING, unique: true },
    // Free-text legacy label alongside categoryId, per existing ProductRecord.category field.
    category: { type: DataTypes.STRING },
    brand: { type: DataTypes.STRING },
    description: { type: DataTypes.TEXT },
    unit: { type: DataTypes.STRING },
    defaultQty: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    basePrice: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    sellingPrice: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
    taxPercent: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    hsnSac: { type: DataTypes.STRING },
    discountPercent: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 0 },
    imageUrl: { type: DataTypes.STRING },
    status: { type: DataTypes.ENUM('active', 'inactive'), allowNull: false, defaultValue: 'active' },
    // Fixed per product, not re-chosen per quotation — see
    // lib/productManagerStore.ts for how this feeds the Product Manager
    // dashboard's rollup.
    type: { type: DataTypes.ENUM('standard', 'custom', 'project_based'), allowNull: false, defaultValue: 'standard' },
    createdBy: { type: DataTypes.UUID },
    // Who the Product Manager dashboard (lib/productManagerStore.ts)
    // attributes this product to. Separate from createdBy on purpose:
    // createdBy is an audit fact (who actually clicked Add Product) and
    // never changes; managerId is a reassignable business assignment — an
    // admin can hand a product to a different Product Manager later
    // without rewriting who created it. Falls back to createdBy when unset
    // (every product that existed before this field was added).
    managerId: { type: DataTypes.UUID },
    // Which department the product belongs to — deliberately NOT derived from
    // the manager. A product can be owned by someone outside the department
    // that sells it (Om Prajapati sits in AI and manages AV products), and
    // before this column the Product Manager screens showed the manager's
    // department, which got exactly those wrong. Null means "not categorised
    // yet"; those screens fall back to the manager's department for it, which
    // is how they behaved before this column existed.
    departmentId: { type: DataTypes.UUID }
  }, {
    tableName: 'products',
    underscored: false,
    paranoid: true
  });

  Product.associate = (models) => {
    Product.belongsTo(models.ProductCategory, { foreignKey: 'categoryId', as: 'productCategory' });
    Product.belongsTo(models.User, { foreignKey: 'createdBy', as: 'creator' });
    Product.belongsTo(models.User, { foreignKey: 'managerId', as: 'manager' });
    Product.belongsTo(models.Department, { foreignKey: 'departmentId', as: 'department' });
    Product.hasMany(models.ProductPricing, { foreignKey: 'productId', as: 'pricingHistory' });
  };

  return Product;
};
